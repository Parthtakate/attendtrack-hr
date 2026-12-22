import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { AttendanceStatus, Role } from '@prisma/client';
import { AttendanceService, evaluateLateArrival } from './attendance.service';
import { PrismaService } from '../../prisma/prisma.service';
import { R2Service } from '../../common/storage/r2.service';
import { AuthUser } from '../../common/decorators/current-user.decorator';

describe('AttendanceService', () => {
  let service: AttendanceService;
  let prisma: {
    user: { findUnique: jest.Mock };
    attendance: {
      findUnique: jest.Mock;
      findFirst: jest.Mock;
      findMany: jest.Mock;
      count: jest.Mock;
      create: jest.Mock;
      update: jest.Mock;
    };
    supervisorTeam: { findMany: jest.Mock };
    shiftAssignment: { findFirst: jest.Mock };
    idempotencyKey: { findUnique: jest.Mock; create: jest.Mock };
    auditLog: { create: jest.Mock };
    $transaction: jest.Mock;
  };
  let r2Service: {
    uploadWebp: jest.Mock;
    deleteObject: jest.Mock;
    getSignedUrl: jest.Mock;
  };

  const employeeUser: AuthUser = {
    userId: 'emp-1',
    phone: '+919876543210',
    role: Role.EMPLOYEE,
    deviceId: 'dev-1',
  };

  const supervisorUser: AuthUser = {
    userId: 'sup-1',
    phone: '+919876543211',
    role: Role.SUPERVISOR,
  };

  const hrUser: AuthUser = {
    userId: 'hr-1',
    phone: '+919876543212',
    role: Role.HR,
  };

  const mockFile = {
    buffer: Buffer.from('webp-bytes'),
    mimetype: 'image/webp',
    originalname: 'selfie.webp',
  } as Express.Multer.File;

  beforeEach(() => {
    prisma = {
      user: { findUnique: jest.fn() },
      attendance: {
        findUnique: jest.fn(),
        findFirst: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
      supervisorTeam: { findMany: jest.fn() },
      shiftAssignment: { findFirst: jest.fn().mockResolvedValue(null) },
      idempotencyKey: { findUnique: jest.fn(), create: jest.fn() },
      auditLog: { create: jest.fn() },
      $transaction: jest.fn(),
    };

    r2Service = {
      uploadWebp: jest.fn().mockResolvedValue('selfies/emp-1/2026-12-19-checkin.webp'),
      deleteObject: jest.fn().mockResolvedValue(undefined),
      getSignedUrl: jest.fn().mockResolvedValue('https://signed.example/selfie.webp'),
    };

    service = new AttendanceService(
      prisma as unknown as PrismaService,
      r2Service as unknown as R2Service,
    );
  });

  it('should check in successfully with valid selfie, GPS, and device', async () => {
    prisma.idempotencyKey.findUnique.mockResolvedValue(null);
    prisma.user.findUnique.mockResolvedValue({
      id: 'emp-1',
      isActive: true,
      deletedAt: null,
      deviceId: 'dev-1',
    });
    prisma.attendance.findUnique.mockResolvedValue(null);
    prisma.$transaction.mockImplementation(async (cb) =>
      cb({
        attendance: {
          create: jest.fn().mockResolvedValue({
            id: 'att-1',
            checkInAt: new Date(),
            status: AttendanceStatus.PRESENT,
          }),
        },
        auditLog: { create: jest.fn() },
        idempotencyKey: { create: jest.fn() },
      }),
    );

    const res = await service.checkIn(
      employeeUser,
      { lat: 19.076, lng: 72.8777, accuracy: 20, deviceId: 'dev-1' },
      mockFile,
      'idem-1',
    );

    expect(res).toMatchObject({ id: 'att-1', status: AttendanceStatus.PRESENT });
    expect(r2Service.uploadWebp).toHaveBeenCalledTimes(1);
  });

  it('should reject check-in when selfie is missing', async () => {
    await expect(
      service.checkIn(
        employeeUser,
        { lat: 19.076, lng: 72.8777, accuracy: 20, deviceId: 'dev-1' },
        undefined,
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('should reject check-in when GPS accuracy > 100m', async () => {
    await expect(
      service.checkIn(
        employeeUser,
        { lat: 19.076, lng: 72.8777, accuracy: 150, deviceId: 'dev-1' },
        mockFile,
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('should reject duplicate daily check-in', async () => {
    prisma.user.findUnique.mockResolvedValue({
      id: 'emp-1',
      isActive: true,
      deletedAt: null,
      deviceId: 'dev-1',
    });
    prisma.attendance.findUnique.mockResolvedValue({ id: 'att-1', deletedAt: null });

    await expect(
      service.checkIn(
        employeeUser,
        { lat: 19.076, lng: 72.8777, accuracy: 20, deviceId: 'dev-1' },
        mockFile,
      ),
    ).rejects.toThrow(ConflictException);
  });

  it('should return stored response for duplicate idempotency key', async () => {
    const cached = { id: 'att-cached', status: AttendanceStatus.PRESENT };
    prisma.idempotencyKey.findUnique.mockResolvedValue({ response: cached });

    const res = await service.checkIn(
      employeeUser,
      { lat: 19.076, lng: 72.8777, accuracy: 20, deviceId: 'dev-1' },
      mockFile,
      'idem-dup',
    );

    expect(res).toEqual(cached);
    expect(r2Service.uploadWebp).not.toHaveBeenCalled();
  });

  it('should fail check-in if R2 upload fails', async () => {
    prisma.user.findUnique.mockResolvedValue({
      id: 'emp-1',
      isActive: true,
      deletedAt: null,
      deviceId: 'dev-1',
    });
    prisma.attendance.findUnique.mockResolvedValue(null);
    r2Service.uploadWebp.mockRejectedValue(new InternalServerErrorException('R2 error'));

    await expect(
      service.checkIn(
        employeeUser,
        { lat: 19.076, lng: 72.8777, accuracy: 20, deviceId: 'dev-1' },
        mockFile,
      ),
    ).rejects.toThrow(InternalServerErrorException);
  });

  it('should clean up R2 object if DB transaction fails', async () => {
    prisma.user.findUnique.mockResolvedValue({
      id: 'emp-1',
      isActive: true,
      deletedAt: null,
      deviceId: 'dev-1',
    });
    prisma.attendance.findUnique.mockResolvedValue(null);
    prisma.$transaction.mockRejectedValue(new Error('DB failure'));

    await expect(
      service.checkIn(
        employeeUser,
        { lat: 19.076, lng: 72.8777, accuracy: 20, deviceId: 'dev-1' },
        mockFile,
      ),
    ).rejects.toThrow('DB failure');

    expect(r2Service.deleteObject).toHaveBeenCalledTimes(1);
  });

  it('should check out and mark HALF_DAY when duration < 5 hours', async () => {
    const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
    prisma.attendance.findUnique.mockResolvedValue({
      id: 'att-1',
      employeeId: 'emp-1',
      date: new Date('2026-12-19T00:00:00.000Z'),
      checkInAt: twoHoursAgo,
      checkOutAt: null,
      deletedAt: null,
    });
    prisma.$transaction.mockImplementation(async (cb) =>
      cb({
        attendance: {
          update: jest.fn().mockResolvedValue({
            id: 'att-1',
            checkOutAt: new Date(),
            workDurationMin: 120,
            status: AttendanceStatus.HALF_DAY,
          }),
        },
        auditLog: { create: jest.fn() },
        idempotencyKey: { create: jest.fn() },
      }),
    );

    const res = await service.checkOut(
      employeeUser,
      'att-1',
      { lat: 19.076, lng: 72.8777, accuracy: 15 },
      mockFile,
    );

    expect(res).toMatchObject({ status: AttendanceStatus.HALF_DAY, workDurationMin: 120 });
  });

  it('should reject checkout when no open attendance record exists', async () => {
    prisma.attendance.findUnique.mockResolvedValue(null);

    await expect(
      service.checkOut(
        employeeUser,
        'att-missing',
        { lat: 19.076, lng: 72.8777, accuracy: 15 },
        mockFile,
      ),
    ).rejects.toThrow(NotFoundException);
  });

  it('should forbid employee from accessing another employee attendance', async () => {
    await expect(
      service.findAll(employeeUser, { employeeId: 'emp-2', page: 1, limit: 20 }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('should forbid supervisor from accessing unassigned employee attendance', async () => {
    prisma.supervisorTeam.findMany.mockResolvedValue([{ employeeId: 'emp-1' }]);

    await expect(
      service.findAll(supervisorUser, { employeeId: 'emp-99', page: 1, limit: 20 }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('should allow HR to access any employee attendance', async () => {
    prisma.attendance.findMany.mockResolvedValue([{ id: 'att-1' }]);
    prisma.attendance.count.mockResolvedValue(1);

    const res = await service.findAll(hrUser, { employeeId: 'emp-99', page: 1, limit: 20 });
    expect(res.items).toHaveLength(1);
    expect(res.meta.total).toBe(1);
  });

  it('should return NOT_CHECKED_IN when no attendance exists', async () => {
    prisma.attendance.findUnique.mockResolvedValue(null);
    prisma.attendance.findFirst.mockResolvedValue(null);

    const res = await service.getTodayState(employeeUser);
    expect(res.state).toBe('NOT_CHECKED_IN');
  });

  it('should return CHECKED_IN for active night shift crossing midnight (<= 16h)', async () => {
    const eightHoursAgo = new Date(Date.now() - 8 * 3600000);
    prisma.attendance.findUnique.mockResolvedValue(null);
    prisma.attendance.findFirst.mockResolvedValue({
      id: 'att-night',
      checkInAt: eightHoursAgo,
      checkOutAt: null,
      deletedAt: null,
    });

    const res = await service.getTodayState(employeeUser);
    expect(res.state).toBe('CHECKED_IN');
    expect(res.attendanceId).toBe('att-night');
  });

  it('should return INCOMPLETE for missed checkout > 16h ago', async () => {
    const twentyHoursAgo = new Date(Date.now() - 20 * 3600000);
    prisma.attendance.findUnique.mockResolvedValue(null);
    prisma.attendance.findFirst.mockResolvedValue({
      id: 'att-missed',
      checkInAt: twentyHoursAgo,
      checkOutAt: null,
      deletedAt: null,
    });

    const res = await service.getTodayState(employeeUser);
    expect(res.state).toBe('INCOMPLETE');
  });

  it('should audit HR manual correction of missed checkout', async () => {
    const checkInAt = new Date('2026-12-19T04:00:00.000Z');
    prisma.attendance.findUnique.mockResolvedValue({
      id: 'att-missed',
      checkInAt,
      checkOutAt: null,
      status: AttendanceStatus.PRESENT,
      workDurationMin: null,
      deletedAt: null,
    });
    const auditCreate = jest.fn();
    prisma.$transaction.mockImplementation(async (cb) =>
      cb({
        attendance: {
          update: jest.fn().mockResolvedValue({
            id: 'att-missed',
            status: AttendanceStatus.PRESENT,
            workDurationMin: 480,
          }),
        },
        auditLog: { create: auditCreate },
      }),
    );

    const res = await service.manualUpdate(hrUser, 'att-missed', {
      checkOutAt: '2026-12-19T12:00:00.000Z',
      reason: 'Forgot to check out',
    });
    expect(res.workDurationMin).toBe(480);
    expect(auditCreate).toHaveBeenCalledTimes(1);
  });

  it('should evaluate late arrival and grace period boundaries in Asia/Kolkata', () => {
    // 09:08 IST (03:38 UTC) within 10m grace of 09:00
    expect(
      evaluateLateArrival(new Date('2026-12-20T03:38:00.000Z'), '09:00', 10),
    ).toEqual({ isLate: false, lateMinutes: 0 });

    // 09:25 IST (03:55 UTC) -> 15 late minutes past 09:10 grace
    expect(
      evaluateLateArrival(new Date('2026-12-20T03:55:00.000Z'), '09:00', 10),
    ).toEqual({ isLate: true, lateMinutes: 15 });
  });

  it('should flag missingShift in fraudFlags when no ShiftAssignment or User.shift exists', async () => {
    prisma.idempotencyKey.findUnique.mockResolvedValue(null);
    prisma.user.findUnique.mockResolvedValue({
      id: 'emp-1',
      isActive: true,
      deletedAt: null,
      deviceId: 'dev-1',
      shift: null,
    });
    prisma.attendance.findUnique.mockResolvedValue(null);
    prisma.shiftAssignment.findFirst.mockResolvedValue(null);

    const createMock = jest.fn().mockResolvedValue({
      id: 'att-no-shift',
      checkInAt: new Date(),
      status: AttendanceStatus.PRESENT,
    });
    prisma.$transaction.mockImplementation(async (cb) =>
      cb({
        attendance: { create: createMock },
        auditLog: { create: jest.fn() },
        idempotencyKey: { create: jest.fn() },
      }),
    );

    await service.checkIn(
      employeeUser,
      { lat: 19.076, lng: 72.8777, accuracy: 20, deviceId: 'dev-1' },
      mockFile,
    );

    expect(createMock).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          fraudFlags: { missingShift: true },
        }),
      }),
    );
  });
});
