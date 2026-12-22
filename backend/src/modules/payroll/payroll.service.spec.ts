import {
  BadRequestException,
  ConflictException,
  InternalServerErrorException,
} from '@nestjs/common';
import {
  AttendanceStatus,
  LeaveType,
  PayrollBatchStatus,
  Role,
  SalaryType,
} from '@prisma/client';
import { PayrollService, calculateSalary } from './payroll.service';
import { PrismaService } from '../../prisma/prisma.service';
import { R2Service } from '../../common/storage/r2.service';
import { FcmService } from '../../common/notifications/fcm.service';
import { AppConfigService } from '../config/app-config.service';
import { HolidaysService } from '../holidays/holidays.service';
import { AuthUser } from '../../common/decorators/current-user.decorator';

describe('PayrollService', () => {
  let service: PayrollService;
  let prisma: {
    idempotencyKey: { findUnique: jest.Mock };
    payrollBatch: { findFirst: jest.Mock; findUnique: jest.Mock; findMany: jest.Mock };
    payrollSnapshot: { findFirst: jest.Mock; findMany: jest.Mock; count: jest.Mock };
    user: { findMany: jest.Mock };
    $transaction: jest.Mock;
  };
  let r2Service: { uploadPdf: jest.Mock; deleteObject: jest.Mock; getSignedUrl: jest.Mock };

  const hr: AuthUser = { userId: 'hr-1', phone: '+919876543212', role: Role.HR };

  beforeEach(() => {
    prisma = {
      idempotencyKey: { findUnique: jest.fn().mockResolvedValue(null) },
      payrollBatch: { findFirst: jest.fn().mockResolvedValue(null), findUnique: jest.fn(), findMany: jest.fn() },
      payrollSnapshot: { findFirst: jest.fn(), findMany: jest.fn(), count: jest.fn() },
      user: { findMany: jest.fn() },
      $transaction: jest.fn(),
    };
    r2Service = {
      uploadPdf: jest.fn().mockResolvedValue('payslips/2026/12/emp-1-v1.pdf'),
      deleteObject: jest.fn().mockResolvedValue(undefined),
      getSignedUrl: jest.fn().mockResolvedValue('https://signed.example/payslip.pdf'),
    };
    service = new PayrollService(
      prisma as unknown as PrismaService,
      r2Service as unknown as R2Service,
      { sendToTokens: jest.fn().mockResolvedValue(undefined) } as unknown as FcmService,
      {
        getSalaryPolicy: jest.fn().mockResolvedValue({
          version: 1,
          basicPct: 50,
          hraPct: 20,
          allowancesPct: 30,
        }),
      } as unknown as AppConfigService,
      {
        getMonthWorkingDays: jest.fn().mockResolvedValue({
          workingDays: 26,
          holidayCalendarVersion: 'IN-2026.2',
          breakdown: {
            calendarDays: 30,
            weeklyOffCount: 4,
            indiaHolidayCount: 0,
            companyHolidayCount: 0,
            workingDays: 26,
          },
          nonWorkingDates: [],
          holidays: [],
        }),
      } as unknown as HolidaysService,
    );
  });

  it('should calculate MONTHLY_FIXED salary with absent and unpaid leave deductions, excluding paid leave', () => {
    const res = calculateSalary({
      salaryType: SalaryType.MONTHLY_FIXED,
      monthlySalary: 26000,
      dailyRate: 0,
      workingDays: 26,
      presentDays: 20,
      absentDays: 2,
      unpaidLeaveDays: 1,
    });
    // Daily rate = 1000; deductions = 2*1000 + 1*1000 = 3000; net = 23000
    expect(res.deductionAmount).toBe(3000);
    expect(res.netPayable).toBe(23000);
  });

  it('should calculate DAILY_WAGE salary as dailyRate * presentDays', () => {
    const res = calculateSalary({
      salaryType: SalaryType.DAILY_WAGE,
      monthlySalary: 0,
      dailyRate: 600,
      workingDays: 26,
      presentDays: 22,
      absentDays: 4,
      unpaidLeaveDays: 0,
    });
    expect(res.deductionAmount).toBe(0);
    expect(res.netPayable).toBe(13200);
  });

  it('should generate a valid PDF buffer via pdf-lib', async () => {
    const pdf = await service.buildPayslipPdf({
      employeeName: 'Ravi Kumar',
      employeeCode: 'EMP-001',
      department: 'Field',
      month: 12,
      year: 2026,
      salaryType: SalaryType.MONTHLY_FIXED,
      baseSalary: 26000,
      workingDays: 26,
      presentDays: 24,
      absentDays: 1,
      leaveDays: 1,
      unpaidLeaveDays: 0,
      deductionAmount: 1000,
      netPayable: 25000,
    });
    expect(pdf.byteLength).toBeGreaterThan(500);
  });

  it('should generate draft batch for 200 employees and increment version for correction batches', async () => {
    prisma.payrollBatch.findFirst.mockResolvedValue({ version: 1 });
    const employees = Array.from({ length: 200 }, (_, i) => ({
      id: `emp-${i + 1}`,
      name: `Employee ${i + 1}`,
      employeeCode: `EMP-${i + 1}`,
      department: 'Field',
      salaryConfigs: [
        { salaryType: SalaryType.MONTHLY_FIXED, monthlySalary: 26000, dailyRate: null },
      ],
      attendances: [{ status: AttendanceStatus.PRESENT, date: new Date('2026-12-01T00:00:00.000Z') }],
      leaves: [
        {
          type: LeaveType.CASUAL,
          isHalfDay: false,
          startDate: new Date('2026-12-02T00:00:00.000Z'),
          endDate: new Date('2026-12-02T00:00:00.000Z'),
        },
      ],
    }));
    prisma.user.findMany.mockResolvedValue(employees);
    prisma.$transaction.mockImplementation(async (cb) =>
      cb({
        payrollBatch: {
          create: jest.fn().mockResolvedValue({ id: 'batch-v2', version: 2, status: PayrollBatchStatus.DRAFT }),
        },
        auditLog: { create: jest.fn() },
        idempotencyKey: { create: jest.fn() },
      }),
    );

    const batch = await service.generateDraft(hr, { month: 12, year: 2026, workingDays: 26 });
    expect(batch).toMatchObject({ version: 2 });
    expect(r2Service.uploadPdf).toHaveBeenCalledTimes(200);
  });

  it('should clean up uploaded PDFs if R2 upload fails mid-batch', async () => {
    prisma.user.findMany.mockResolvedValue([
      {
        id: 'emp-1',
        name: 'Emp 1',
        employeeCode: 'EMP-1',
        department: 'Field',
        salaryConfigs: [{ salaryType: SalaryType.MONTHLY_FIXED, monthlySalary: 26000, dailyRate: null }],
        attendances: [],
        leaves: [],
      },
      {
        id: 'emp-2',
        name: 'Emp 2',
        employeeCode: 'EMP-2',
        department: 'Field',
        salaryConfigs: [{ salaryType: SalaryType.MONTHLY_FIXED, monthlySalary: 26000, dailyRate: null }],
        attendances: [],
        leaves: [],
      },
    ]);
    r2Service.uploadPdf
      .mockResolvedValueOnce('payslips/2026/12/emp-1-v1.pdf')
      .mockRejectedValueOnce(new InternalServerErrorException('R2 failure'));

    await expect(
      service.generateDraft(hr, { month: 12, year: 2026, workingDays: 26 }),
    ).rejects.toThrow(InternalServerErrorException);
    expect(r2Service.deleteObject).toHaveBeenCalledTimes(1);
  });

  it('should reject finalizing an already FINALIZED batch (immutable)', async () => {
    prisma.payrollBatch.findUnique.mockResolvedValue({
      id: 'batch-1',
      status: PayrollBatchStatus.FINALIZED,
    });

    await expect(service.finalizeBatch(hr, 'batch-1')).rejects.toThrow(
      ConflictException,
    );
  });

  it('should reject finalizing a DRAFT batch with zero snapshots', async () => {
    prisma.payrollBatch.findUnique.mockResolvedValue({
      id: 'batch-empty',
      status: PayrollBatchStatus.DRAFT,
    });
    prisma.payrollSnapshot.count.mockResolvedValue(0);

    await expect(service.finalizeBatch(hr, 'batch-empty')).rejects.toThrow(
      new BadRequestException(
        'Cannot finalize payroll batch with zero eligible employees',
      ),
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('should finalize a DRAFT batch when snapshot count is greater than zero', async () => {
    prisma.payrollBatch.findUnique.mockResolvedValue({
      id: 'batch-valid',
      status: PayrollBatchStatus.DRAFT,
    });
    prisma.payrollSnapshot.count.mockResolvedValue(3);
    const updateMock = jest.fn().mockResolvedValue({
      id: 'batch-valid',
      status: PayrollBatchStatus.FINALIZED,
    });
    const auditMock = jest.fn();
    prisma.$transaction.mockImplementation(async (cb: any) =>
      cb({
        payrollBatch: { update: updateMock },
        auditLog: { create: auditMock },
      }),
    );

    const res = await service.finalizeBatch(hr, 'batch-valid');

    expect(res.status).toBe(PayrollBatchStatus.FINALIZED);
    expect(updateMock).toHaveBeenCalledWith({
      where: { id: 'batch-valid' },
      data: { status: PayrollBatchStatus.FINALIZED },
    });
    expect(auditMock).toHaveBeenCalledTimes(1);
  });

  it('should return excludedCount and excludedEmployees and log them in AuditLog when salary config is missing', async () => {
    prisma.user.findMany.mockResolvedValue([
      {
        id: 'emp-no-sal',
        name: 'No Salary Emp',
        employeeCode: 'EMP-999',
        department: 'Ops',
        salaryConfigs: [],
        attendances: [],
        leaves: [],
      },
    ]);
    const auditMock = jest.fn().mockResolvedValue({});
    prisma.$transaction.mockImplementation(async (cb: any) =>
      cb({
        payrollBatch: {
          create: jest.fn().mockResolvedValue({
            id: 'batch-excl',
            month: 12,
            year: 2026,
            version: 1,
            status: PayrollBatchStatus.DRAFT,
            snapshots: [],
          }),
        },
        auditLog: { create: auditMock },
        idempotencyKey: { create: jest.fn() },
      }),
    );

    const res: any = await service.generateDraft(hr, {
      month: 12,
      year: 2026,
      workingDays: 26,
    });

    expect(res.excludedCount).toBe(1);
    expect(res.excludedEmployees).toEqual([
      {
        employeeId: 'emp-no-sal',
        name: 'No Salary Emp',
        employeeCode: 'EMP-999',
        reason: 'Missing salary configuration for period',
      },
    ]);
    expect(auditMock).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          meta: expect.objectContaining({
            excludedCount: 1,
            excludedEmployees: res.excludedEmployees,
          }),
        }),
      }),
    );
  });
});
