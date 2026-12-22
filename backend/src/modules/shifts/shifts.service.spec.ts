import { ConflictException, NotFoundException } from '@nestjs/common';
import { Role } from '@prisma/client';
import { ShiftsService } from './shifts.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthUser } from '../../common/decorators/current-user.decorator';

describe('ShiftsService', () => {
  let service: ShiftsService;
  let prisma: {
    shift: { findUnique: jest.Mock; findMany: jest.Mock };
    shiftAssignment: { findFirst: jest.Mock; findMany: jest.Mock };
    $transaction: jest.Mock;
  };

  const hr: AuthUser = { userId: 'hr-1', phone: '+919876543211', role: Role.HR };

  beforeEach(() => {
    prisma = {
      shift: { findUnique: jest.fn(), findMany: jest.fn() },
      shiftAssignment: { findFirst: jest.fn(), findMany: jest.fn() },
      $transaction: jest.fn(),
    };
    service = new ShiftsService(prisma as unknown as PrismaService);
  });

  it('should create a shift and log audit entry', async () => {
    prisma.shift.findUnique.mockResolvedValue(null);
    const auditCreate = jest.fn();
    prisma.$transaction.mockImplementation(async (cb) =>
      cb({
        shift: {
          create: jest.fn().mockResolvedValue({ id: 'sh-1', code: 'NIGHT-22' }),
        },
        auditLog: { create: auditCreate },
      }),
    );

    const res = await service.create(hr, {
      code: 'NIGHT-22',
      name: 'Night Shift',
      startTime: '22:00',
      endTime: '06:00',
      breakMinutes: 60,
      graceMinutes: 10,
      halfDayThresholdMin: 300,
      overtimeEligible: true,
      isNightShift: true,
    });

    expect(res.code).toBe('NIGHT-22');
    expect(auditCreate).toHaveBeenCalledTimes(1);
  });

  it('should reject overlapping active shift assignment', async () => {
    prisma.shift.findUnique.mockResolvedValue({ id: 'sh-1', isActive: true });
    prisma.shiftAssignment.findFirst.mockResolvedValue({ id: 'sa-existing' });

    await expect(
      service.assign(hr, {
        employeeId: 'emp-1',
        shiftId: 'sh-1',
        effectiveFrom: '2026-12-21',
      }),
    ).rejects.toThrow(ConflictException);
  });

  it('should throw NotFoundException when assigning an inactive/missing shift', async () => {
    prisma.shift.findUnique.mockResolvedValue(null);

    await expect(
      service.assign(hr, {
        employeeId: 'emp-1',
        shiftId: 'sh-missing',
        effectiveFrom: '2026-12-21',
      }),
    ).rejects.toThrow(NotFoundException);
  });
});
