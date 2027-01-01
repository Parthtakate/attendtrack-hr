import { ConflictException, ForbiddenException } from '@nestjs/common';
import { AttendanceStatus, LeaveStatus, LeaveType, Role } from '@prisma/client';
import { LeavesService } from './leaves.service';
import { LeaveBalancesService } from './leave-balances.service';
import { PrismaService } from '../../prisma/prisma.service';
import { FcmService } from '../../common/notifications/fcm.service';
import { HolidaysService } from '../holidays/holidays.service';
import { AuthUser } from '../../common/decorators/current-user.decorator';

const day = (key: string) => new Date(`${key}T00:00:00.000Z`);

/** The rules that can be checked without a database; the rest is in test/leaves.int-spec.ts. */
describe('LeavesService', () => {
  const employee: AuthUser = { userId: 'emp-1', phone: '+919876543210', role: Role.EMPLOYEE };
  const hr: AuthUser = { userId: 'hr-1', phone: '+919876543212', role: Role.HR };
  const supervisor: AuthUser = { userId: 'sup-1', phone: '+919876543211', role: Role.SUPERVISOR };

  const pending = {
    id: 'lv-1',
    employeeId: 'emp-1',
    type: LeaveType.CASUAL,
    // A Saturday to a Monday.
    startDate: day('2026-12-19'),
    endDate: day('2026-12-21'),
    isHalfDay: false,
    halfDaySession: null,
    days: 2,
    countedDates: ['2026-12-19', '2026-12-21'],
    status: LeaveStatus.PENDING as LeaveStatus,
    deletedAt: null,
  };

  const setUp = (leave: object = pending, balance: object | null = { totalAllowed: 6, used: 1 }) => {
    const row = balance && { employeeId: 'emp-1', leaveType: LeaveType.CASUAL, ...balance };
    const prisma = {
      $queryRaw: jest.fn().mockResolvedValue([
        { id: 'emp-1', isActive: true },
        { id: 'hr-1', isActive: true },
      ]),
      $transaction: jest.fn(),
      leave: {
        findUnique: jest.fn().mockResolvedValue(leave),
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn(({ data }) => Promise.resolve(data)),
        update: jest.fn(({ data }) => Promise.resolve({ ...leave, ...data })),
      },
      leaveBalance: {
        findMany: jest.fn().mockResolvedValue(row ? [row] : []),
        update: jest.fn(),
      },
      attendance: {
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
        upsert: jest.fn(),
        updateMany: jest.fn(),
      },
      auditLog: { create: jest.fn() },
      payrollBatch: { findMany: jest.fn().mockResolvedValue([]) },
      user: { findMany: jest.fn().mockResolvedValue([{ fcmToken: 'tok-1' }]) },
      idempotencyKey: { findUnique: jest.fn().mockResolvedValue(null), create: jest.fn() },
    };
    prisma.$transaction.mockImplementation((work) => work(prisma));
    const fcm = { sendToTokens: jest.fn().mockResolvedValue(undefined) };
    const holidays = {
      getMonthWorkingDays: jest.fn().mockResolvedValue({ nonWorkingDates: ['2026-12-20'] }),
    };
    const service = new LeavesService(
      prisma as unknown as PrismaService,
      fcm as unknown as FcmService,
      holidays as unknown as HolidaysService,
      new LeaveBalancesService(prisma as unknown as PrismaService),
    );
    return { service, prisma, fcm };
  };

  const request = {
    type: LeaveType.CASUAL,
    startDate: '2026-12-19',
    endDate: '2026-12-21',
    isHalfDay: false,
    reason: 'Family function',
  };

  it('saves a request without the Sunday and tells HR without naming the kind of leave', async () => {
    const { service, fcm } = setUp();
    const leave = await service.apply(employee, request, 'key-1');
    expect(leave).toMatchObject({ status: LeaveStatus.PENDING, days: 2 });
    expect(fcm.sendToTokens).toHaveBeenCalledWith(
      ['tok-1'],
      'New Leave Request',
      expect.not.stringMatching(/casual/i),
      { leaveId: leave.id },
    );
  });

  it('keeps the request when the push message fails', async () => {
    const { service, fcm } = setUp();
    fcm.sendToTokens.mockRejectedValue(new Error('offline'));
    await expect(service.apply(employee, request)).resolves.toMatchObject({ days: 2 });
  });

  it('charges working days and marks only them as leave when approving', async () => {
    const { service, prisma } = setUp();
    const leave = await service.approve(hr, 'lv-1', {});
    expect(leave.status).toBe(LeaveStatus.APPROVED);
    expect(prisma.leaveBalance.update).toHaveBeenCalledTimes(1);
    expect(prisma.leaveBalance.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { used: { increment: 2 } } }),
    );
    expect(prisma.attendance.upsert).toHaveBeenCalledTimes(2);
  });

  it('charges 0.5 for a half day and leaves attendance alone', async () => {
    const { service, prisma } = setUp({
      ...pending,
      endDate: pending.startDate,
      isHalfDay: true,
      halfDaySession: 'FIRST_HALF',
    });
    await service.approve(hr, 'lv-1', {});
    expect(prisma.leaveBalance.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { used: { increment: 0.5 } } }),
    );
    expect(prisma.attendance.upsert).not.toHaveBeenCalled();
  });

  it('never touches a balance for unpaid leave', async () => {
    const { service, prisma } = setUp({ ...pending, type: LeaveType.UNPAID }, null);
    await service.approve(hr, 'lv-1', {});
    expect(prisma.leaveBalance.update).not.toHaveBeenCalled();
  });

  it('refuses to approve more days than are left', async () => {
    const { service, prisma } = setUp(pending, { totalAllowed: 6, used: 5 });
    await expect(service.approve(hr, 'lv-1', {})).rejects.toThrow('Needed: 2, left: 1');
    expect(prisma.leave.update).not.toHaveBeenCalled();
  });

  it('refuses decisions about own leave and by a supervisor', async () => {
    const { service, prisma } = setUp({ ...pending, employeeId: 'hr-1' });
    await expect(service.approve(hr, 'lv-1', {})).rejects.toThrow(ForbiddenException);
    await expect(service.reject(hr, 'lv-1', { reviewNote: 'x' })).rejects.toThrow(ForbiddenException);
    await expect(service.approve(supervisor, 'lv-1', {})).rejects.toThrow(ForbiddenException);
    await expect(service.cancel(supervisor, 'lv-1', { reason: 'x' })).rejects.toThrow(
      ForbiddenException,
    );
    expect(prisma.leave.update).not.toHaveBeenCalled();
  });

  it('rejects only requests that still wait', async () => {
    const { service, prisma } = setUp({ ...pending, status: LeaveStatus.APPROVED });
    await expect(service.reject(hr, 'lv-1', { reviewNote: 'x' })).rejects.toThrow(ConflictException);
    expect(prisma.leaveBalance.update).not.toHaveBeenCalled();
  });

  it('gives days back and does not mark them absent when HR cancels approved leave', async () => {
    const { service, prisma } = setUp({ ...pending, status: LeaveStatus.APPROVED });
    prisma.payrollBatch.findMany.mockResolvedValue([{ year: 2026, month: 12 }]);
    const leave = await service.cancel(hr, 'lv-1', { reason: 'Not needed' });
    expect(leave).toMatchObject({
      status: LeaveStatus.CANCELLED,
      finalizedPayrollMonths: ['2026-12'],
    });
    expect(prisma.leaveBalance.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { used: { increment: -2 } } }),
    );
    expect(prisma.attendance.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ deviceId: 'SYSTEM', status: AttendanceStatus.LEAVE }),
      data: { deletedAt: expect.any(Date) },
    });
  });
});
