import { InternalServerErrorException } from '@nestjs/common';
import { AttendanceStatus, PayrollBatchStatus, Role, SalaryType } from '@prisma/client';
import { PayrollService } from './payroll.service';
import { PrismaService } from '../../prisma/prisma.service';
import { R2Service } from '../../common/storage/r2.service';
import { FcmService } from '../../common/notifications/fcm.service';
import { AppConfigService } from '../config/app-config.service';
import { HolidaysService } from '../holidays/holidays.service';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import * as payslip from './payslip-pdf';

/** Finalizing, corrections and simultaneous requests are in test/payroll.int-spec.ts. */
describe('PayrollService', () => {
  let service: PayrollService;
  let prisma: any;
  let uploadPdf: jest.Mock;
  let deleteObject: jest.Mock;
  let created: any;

  const hr: AuthUser = { userId: 'hr-1', phone: '+919876543212', role: Role.HR };
  const november = { month: 11, year: 2026 };

  const employee = (number: number, data: object = {}) => ({
    id: `emp-${number}`,
    name: `Employee ${number}`,
    employeeCode: `EMP-${number}`,
    department: 'Field',
    role: Role.EMPLOYEE,
    isActive: true,
    deletedAt: null,
    dateOfJoining: null,
    exitDate: null,
    salaryConfigs: [
      {
        salaryType: SalaryType.MONTHLY_FIXED,
        monthlySalary: 26000,
        dailyRate: null,
        effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
      },
    ],
    attendances: [
      {
        date: new Date('2026-11-02T00:00:00.000Z'),
        status: AttendanceStatus.PRESENT,
        checkOutAt: new Date('2026-11-02T12:30:00.000Z'),
        deviceId: 'dev-1',
      },
    ],
    leaves: [],
    ...data,
  });

  beforeEach(() => {
    created = undefined;
    prisma = {
      $executeRaw: jest.fn(),
      idempotencyKey: { findUnique: jest.fn().mockResolvedValue(null), create: jest.fn() },
      payrollBatch: {
        findFirst: jest.fn().mockResolvedValue(null),
        findUnique: jest.fn(async () => created ?? null),
        count: jest.fn().mockResolvedValue(0),
        create: jest.fn(async ({ data }) => {
          const snapshots = data.snapshots.create.map((s: any) => ({
            ...s,
            employee: { id: s.employeeId, name: 'नाम', englishName: null },
          }));
          created = { ...data, snapshots };
        }),
      },
      payrollSnapshot: { findFirst: jest.fn().mockResolvedValue(null) },
      user: { findMany: jest.fn().mockResolvedValue([]) },
      auditLog: { create: jest.fn() },
      $transaction: jest.fn((work) => work(prisma)),
    };
    uploadPdf = jest.fn();
    deleteObject = jest.fn();
    service = new PayrollService(
      prisma as PrismaService,
      { uploadPdf, deleteObject } as unknown as R2Service,
      { sendToTokens: jest.fn() } as unknown as FcmService,
      {
        getSalaryPolicy: jest
          .fn()
          .mockResolvedValue({ version: 1, basicPct: 50, hraPct: 20, allowancesPct: 30 }),
      } as unknown as AppConfigService,
      {
        getMonthWorkingDays: jest.fn().mockResolvedValue({
          workingDays: 26,
          holidayCalendarVersion: 'IN-2026.2',
          breakdown: { weeklyOffCount: 4, indiaHolidayCount: 0, companyHolidayCount: 0 },
          nonWorkingDates: [],
        }),
      } as unknown as HolidaysService,
    );
  });

  afterEach(() => jest.restoreAllMocks());

  it('makes one entry and one payslip for each of 200 employees, as the next version', async () => {
    prisma.payrollBatch.findFirst.mockImplementation(async ({ where }: any) =>
      where.status ? null : { version: 1 },
    );
    prisma.user.findMany.mockResolvedValue(Array.from({ length: 200 }, (_, i) => employee(i + 1)));

    const batch = await service.generateDraft(hr, november);
    expect(batch).toMatchObject({ version: 2, status: PayrollBatchStatus.DRAFT });
    expect(new Set(created.snapshots.map((s: any) => s.employeeId)).size).toBe(200);
    expect(new Set(uploadPdf.mock.calls.map(([key]) => key)).size).toBe(200);
  });

  it('removes the uploaded payslips when an upload fails', async () => {
    prisma.user.findMany.mockResolvedValue([employee(1), employee(2)]);
    uploadPdf
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new InternalServerErrorException('R2 failure'));

    await expect(service.generateDraft(hr, november)).rejects.toThrow('R2 failure');
    expect(deleteObject.mock.calls).toEqual([[uploadPdf.mock.calls[0][0]]]);
    expect(prisma.payrollBatch.create).not.toHaveBeenCalled();
  });

  it('keeps the payslips when only the answer fails after saving', async () => {
    prisma.user.findMany.mockResolvedValueOnce([employee(1)]).mockRejectedValue(new Error('lost'));
    await expect(service.generateDraft(hr, november)).rejects.toThrow('lost');
    expect(created).toBeDefined();
    expect(deleteObject).not.toHaveBeenCalled();
  });

  it('keeps the payslips when nobody knows whether the payroll was saved', async () => {
    prisma.user.findMany.mockResolvedValue([employee(1)]);
    prisma.$transaction.mockRejectedValue(new Error('connection lost'));
    prisma.payrollBatch.findUnique.mockRejectedValue(new Error('still no connection'));
    await expect(service.generateDraft(hr, november)).rejects.toThrow('connection lost');
    expect(uploadPdf).toHaveBeenCalledTimes(1);
    expect(deleteObject).not.toHaveBeenCalled();
  });

  it('prints the English name, and makes no payslip while it is missing', async () => {
    const create = jest.spyOn(payslip, 'createPayslipPdf');
    prisma.user.findMany.mockResolvedValue([
      employee(1, { name: 'अमित कुमार', englishName: 'Amit Kumar' }),
      employee(2, { name: 'राहुल शर्मा', englishName: null }),
    ]);
    const batch = await service.generateDraft(hr, november);
    expect(create.mock.calls.map(([input]) => input.employeeName)).toEqual(['Amit Kumar']);
    expect(batch.snapshots.map((s: any) => [s.employeeName, s.notes])).toEqual([
      ['Amit Kumar', []],
      [null, ['There is no payslip without an English name']],
    ]);
    const codes = batch.problems.map((p) => p.code);
    expect(codes).toContain('PAYROLL_ENGLISH_NAME_MISSING');
    expect(codes).not.toContain('PAYROLL_PAYSLIP_MISSING');
  });

  it('goes on with the others when one payslip cannot be created, and names the problem', async () => {
    prisma.user.findMany.mockResolvedValue([employee(1), employee(2)]);
    jest.spyOn((service as any).logger, 'error').mockImplementation();
    jest.spyOn(payslip, 'createPayslipPdf').mockRejectedValueOnce(new Error('broken'));

    const batch = await service.generateDraft(hr, november);
    expect(batch.snapshots.map((s: any) => [s.payslipKey === null, s.notes])).toEqual([
      [true, ['The payslip PDF could not be created']],
      [false, []],
    ]);
    expect(batch.problems.map((p) => p.code)).toContain('PAYROLL_PAYSLIP_MISSING');
  });

  it('lists people who are left out, with the reason, also in the audit log', async () => {
    prisma.user.findMany.mockResolvedValue([employee(1, { salaryConfigs: [] })]);
    const batch = await service.generateDraft(hr, november);

    const excludedEmployees = [
      {
        employeeId: 'emp-1',
        name: 'Employee 1',
        employeeCode: 'EMP-1',
        reason: 'Missing salary configuration for period',
      },
    ];
    expect(batch).toMatchObject({ excludedCount: 1, excludedEmployees });
    expect(prisma.auditLog.create.mock.calls[0][0].data.meta).toMatchObject({
      excludedCount: 1,
      excludedEmployees,
    });
  });

  it('writes no salary into the audit log or the table for repeated requests', async () => {
    prisma.user.findMany.mockResolvedValue([employee(1)]);
    await service.generateDraft(hr, november, 'key-1');
    const written = JSON.stringify([
      prisma.auditLog.create.mock.calls,
      prisma.idempotencyKey.create.mock.calls,
    ]);
    expect(written).toContain('PAYROLL_DRAFT_GENERATED');
    expect(written).not.toMatch(/26000|salary|netPayable/i);
  });
});
