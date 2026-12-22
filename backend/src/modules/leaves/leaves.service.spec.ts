import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { AttendanceStatus, LeaveStatus, LeaveType, Role } from '@prisma/client';
import { LeavesService } from './leaves.service';
import { PrismaService } from '../../prisma/prisma.service';
import { FcmService } from '../../common/notifications/fcm.service';
import { AuthUser } from '../../common/decorators/current-user.decorator';

describe('LeavesService', () => {
  let service: LeavesService;
  let prisma: {
    leave: { findFirst: jest.Mock; findUnique: jest.Mock; findMany: jest.Mock; count: jest.Mock };
    leaveBalance: { findMany: jest.Mock };
    supervisorTeam: { findMany: jest.Mock; findFirst: jest.Mock };
    user: { findMany: jest.Mock; findUnique: jest.Mock };
    idempotencyKey: { findUnique: jest.Mock };
    $transaction: jest.Mock;
  };
  let fcmService: { sendToTokens: jest.Mock };

  const employee: AuthUser = { userId: 'emp-1', phone: '+919876543210', role: Role.EMPLOYEE };
  const hr: AuthUser = { userId: 'hr-1', phone: '+919876543212', role: Role.HR };
  const supervisor: AuthUser = { userId: 'sup-1', phone: '+919876543211', role: Role.SUPERVISOR };

  beforeEach(() => {
    prisma = {
      leave: { findFirst: jest.fn(), findUnique: jest.fn(), findMany: jest.fn(), count: jest.fn() },
      leaveBalance: { findMany: jest.fn() },
      supervisorTeam: { findMany: jest.fn(), findFirst: jest.fn() },
      user: { findMany: jest.fn().mockResolvedValue([{ fcmToken: 'hr-tok-1' }]), findUnique: jest.fn().mockResolvedValue({ fcmToken: 'emp-tok-1' }) },
      idempotencyKey: { findUnique: jest.fn().mockResolvedValue(null) },
      $transaction: jest.fn(),
    };
    fcmService = { sendToTokens: jest.fn().mockResolvedValue(undefined) };
    service = new LeavesService(
      prisma as unknown as PrismaService,
      fcmService as unknown as FcmService,
    );
  });

  it('should submit leave and notify HR via FCM', async () => {
    prisma.leave.findFirst.mockResolvedValue(null);
    prisma.$transaction.mockImplementation(async (cb) =>
      cb({
        leave: { create: jest.fn().mockResolvedValue({ id: 'lv-1', status: LeaveStatus.PENDING }) },
        auditLog: { create: jest.fn() },
        idempotencyKey: { create: jest.fn() },
      }),
    );

    const res = await service.apply(
      employee,
      { type: LeaveType.CASUAL, startDate: '2026-12-20', endDate: '2026-12-21', isHalfDay: false },
      'idem-lv-1',
    );
    expect(res).toMatchObject({ id: 'lv-1', status: LeaveStatus.PENDING });
    expect(fcmService.sendToTokens).toHaveBeenCalledWith(
      ['hr-tok-1'],
      'New Leave Request',
      expect.any(String),
      { leaveId: 'lv-1' },
    );
  });

  it('should reject half-day leave spanning multiple dates', async () => {
    await expect(
      service.apply(employee, {
        type: LeaveType.SICK,
        startDate: '2026-12-20',
        endDate: '2026-12-21',
        isHalfDay: true,
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('should reject overlapping leave requests', async () => {
    prisma.leave.findFirst.mockResolvedValue({ id: 'lv-existing' });

    await expect(
      service.apply(employee, {
        type: LeaveType.CASUAL,
        startDate: '2026-12-20',
        endDate: '2026-12-20',
        isHalfDay: false,
      }),
    ).rejects.toThrow(ConflictException);
  });

  it('should approve paid leave, increment balance, update attendance to LEAVE, and notify employee', async () => {
    prisma.leave.findUnique.mockResolvedValue({
      id: 'lv-1',
      employeeId: 'emp-1',
      type: LeaveType.CASUAL,
      startDate: new Date('2026-12-20T00:00:00.000Z'),
      endDate: new Date('2026-12-21T00:00:00.000Z'),
      isHalfDay: false,
      status: LeaveStatus.PENDING,
      deletedAt: null,
    });

    const upsertBalance = jest.fn();
    const upsertAttendance = jest.fn();
    prisma.$transaction.mockImplementation(async (cb) =>
      cb({
        leave: { update: jest.fn().mockResolvedValue({ id: 'lv-1', status: LeaveStatus.APPROVED }) },
        leaveBalance: { upsert: upsertBalance },
        attendance: { upsert: upsertAttendance },
        auditLog: { create: jest.fn() },
      }),
    );

    const res = await service.approve(hr, 'lv-1', { reviewNote: 'Approved' });
    expect(res.status).toBe(LeaveStatus.APPROVED);
    expect(upsertBalance).toHaveBeenCalledTimes(1);
    expect(upsertAttendance).toHaveBeenCalledTimes(2);
    expect(fcmService.sendToTokens).toHaveBeenCalledWith(
      ['emp-tok-1'],
      'Leave Approved',
      expect.any(String),
      { leaveId: 'lv-1' },
    );
  });

  it('should not touch leave_balances when approving UNPAID leave', async () => {
    prisma.leave.findUnique.mockResolvedValue({
      id: 'lv-unpaid',
      employeeId: 'emp-1',
      type: LeaveType.UNPAID,
      startDate: new Date('2026-12-22T00:00:00.000Z'),
      endDate: new Date('2026-12-22T00:00:00.000Z'),
      isHalfDay: false,
      status: LeaveStatus.PENDING,
      deletedAt: null,
    });

    const upsertBalance = jest.fn();
    prisma.$transaction.mockImplementation(async (cb) =>
      cb({
        leave: { update: jest.fn().mockResolvedValue({ id: 'lv-unpaid', status: LeaveStatus.APPROVED }) },
        leaveBalance: { upsert: upsertBalance },
        attendance: { upsert: jest.fn() },
        auditLog: { create: jest.fn() },
      }),
    );

    await service.approve(hr, 'lv-unpaid', {});
    expect(upsertBalance).not.toHaveBeenCalled();
  });

  it('should reverse balance and revert attendance status when rejecting an approved leave', async () => {
    prisma.leave.findUnique.mockResolvedValue({
      id: 'lv-1',
      employeeId: 'emp-1',
      type: LeaveType.EARNED,
      startDate: new Date('2026-12-20T00:00:00.000Z'),
      endDate: new Date('2026-12-20T00:00:00.000Z'),
      isHalfDay: false,
      status: LeaveStatus.APPROVED,
      deletedAt: null,
    });

    const updateManyBalance = jest.fn();
    const updateManyAttendance = jest.fn();
    prisma.$transaction.mockImplementation(async (cb) =>
      cb({
        leave: { update: jest.fn().mockResolvedValue({ id: 'lv-1', status: LeaveStatus.REJECTED }) },
        leaveBalance: { updateMany: updateManyBalance },
        attendance: { updateMany: updateManyAttendance },
        auditLog: { create: jest.fn() },
      }),
    );

    const res = await service.reject(hr, 'lv-1', { reviewNote: 'Cancelled' });
    expect(res.status).toBe(LeaveStatus.REJECTED);
    expect(updateManyBalance).toHaveBeenCalledTimes(1);
    expect(updateManyAttendance).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { status: AttendanceStatus.ABSENT },
      }),
    );
  });

  it('should forbid supervisor from viewing unassigned employee leave balances', async () => {
    prisma.supervisorTeam.findFirst.mockResolvedValue(null);
    await expect(service.getBalances(supervisor, 'emp-99', 2026)).rejects.toThrow(
      ForbiddenException,
    );
  });
});
