import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { AttendanceStatus, Role } from '@prisma/client';
import { LocationService } from './location.service';
import { PrismaService } from '../../prisma/prisma.service';
import { R2Service } from '../../common/storage/r2.service';
import { AuthUser } from '../../common/decorators/current-user.decorator';

describe('LocationService', () => {
  let service: LocationService;
  let prisma: {
    attendance: { findUnique: jest.Mock; update: jest.Mock };
    locationPing: { findFirst: jest.Mock; create: jest.Mock };
    supervisorTeam: { findFirst: jest.Mock };
    idempotencyKey: { findUnique: jest.Mock; create: jest.Mock };
  };
  let r2Service: { getSignedUrl: jest.Mock };

  const employee: AuthUser = {
    userId: 'emp-1',
    phone: '+919876543210',
    role: Role.EMPLOYEE,
  };

  const baseDto = {
    attendanceId: 'att-1',
    lat: 19.076,
    lng: 72.8777,
    accuracy: 20,
    batteryLevel: 80,
    clientAt: '2026-12-19T13:10:00.000Z',
  };

  beforeEach(() => {
    prisma = {
      attendance: { findUnique: jest.fn(), update: jest.fn() },
      locationPing: { findFirst: jest.fn(), create: jest.fn() },
      supervisorTeam: { findFirst: jest.fn() },
      idempotencyKey: { findUnique: jest.fn(), create: jest.fn() },
    };
    r2Service = {
      getSignedUrl: jest.fn().mockResolvedValue('https://signed.example/selfie.webp'),
    };

    service = new LocationService(
      prisma as unknown as PrismaService,
      r2Service as unknown as R2Service,
    );
  });

  it('should store a valid location ping with server timestamp', async () => {
    prisma.idempotencyKey.findUnique.mockResolvedValue(null);
    prisma.attendance.findUnique.mockResolvedValue({
      id: 'att-1',
      employeeId: 'emp-1',
      status: 'PRESENT',
      checkInAt: new Date(),
      checkOutAt: null,
      deletedAt: null,
    });
    prisma.locationPing.findFirst.mockResolvedValue(null);
    prisma.locationPing.create.mockResolvedValue({
      id: 'ping-1',
      serverAt: new Date(),
    });

    const res = await service.ping(employee, baseDto, 'idem-loc-1');
    expect(res).toMatchObject({ id: 'ping-1', skipped: false });
    expect(prisma.locationPing.create).toHaveBeenCalledTimes(1);
    expect(prisma.attendance.update).toHaveBeenCalledWith({
      where: { id: 'att-1' },
      data: { lastLocationAt: expect.any(Date), locationAlertAt: null },
    });
  });

  it('should reject ping when GPS accuracy > 100m', async () => {
    await expect(
      service.ping(employee, { ...baseDto, accuracy: 120 }),
    ).rejects.toThrow(BadRequestException);
  });

  it('should reject ping when attendance does not exist', async () => {
    prisma.attendance.findUnique.mockResolvedValue(null);

    await expect(service.ping(employee, baseDto)).rejects.toThrow(
      NotFoundException,
    );
  });

  it('should forbid ping for another employee attendance', async () => {
    prisma.attendance.findUnique.mockResolvedValue({
      id: 'att-1',
      employeeId: 'emp-2',
      checkInAt: new Date(),
      checkOutAt: null,
      deletedAt: null,
    });

    await expect(service.ping(employee, baseDto)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('should reject ping after checkout', async () => {
    prisma.attendance.findUnique.mockResolvedValue({
      id: 'att-1',
      employeeId: 'emp-1',
      status: 'PRESENT',
      checkInAt: new Date(),
      checkOutAt: new Date(),
      deletedAt: null,
    });

    await expect(service.ping(employee, baseDto)).rejects.toThrow(
      ConflictException,
    );
    expect(prisma.attendance.update).not.toHaveBeenCalled();
  });

  it.each([
    [15 * 60 + 59, true],
    [16 * 60 + 1, false],
  ])('should handle a ping %i minutes after check-in (accepted: %s)', async (minutes, accepted) => {
    prisma.attendance.findUnique.mockResolvedValue({
      id: 'att-1',
      employeeId: 'emp-1',
      status: 'PRESENT',
      checkInAt: new Date(Date.now() - minutes * 60000),
      checkOutAt: null,
      deletedAt: null,
    });
    prisma.locationPing.create.mockResolvedValue({ id: 'ping-1', serverAt: new Date() });

    const ping = service.ping(employee, baseDto);
    if (accepted) {
      await expect(ping).resolves.toMatchObject({ skipped: false });
    } else {
      await expect(ping).rejects.toMatchObject({ response: { code: 'SHIFT_OVER' } });
      expect(prisma.locationPing.create).not.toHaveBeenCalled();
      expect(prisma.attendance.update).not.toHaveBeenCalled();
    }
  });

  it('should skip storing ping if distance < 50m from previous point', async () => {
    prisma.attendance.findUnique.mockResolvedValue({
      id: 'att-1',
      employeeId: 'emp-1',
      status: 'PRESENT',
      checkInAt: new Date(),
      checkOutAt: null,
      deletedAt: null,
    });
    // ~11 metres away
    prisma.locationPing.findFirst.mockResolvedValue({
      lat: 19.0761,
      lng: 72.8777,
    });

    const res = await service.ping(employee, baseDto);
    expect(res).toMatchObject({ skipped: true, reason: 'DUPLICATE_DISTANCE' });
    expect(prisma.locationPing.create).not.toHaveBeenCalled();
    // The phone is still sending, so this is not a missing location.
    expect(prisma.attendance.update).toHaveBeenCalledWith({
      where: { id: 'att-1' },
      data: { lastLocationAt: expect.any(Date), locationAlertAt: null },
    });
  });

  it('should return cached response for duplicate idempotency key', async () => {
    const cached = { id: 'ping-cached', skipped: false };
    prisma.idempotencyKey.findUnique.mockResolvedValue({ response: cached });

    const res = await service.ping(employee, baseDto, 'idem-dup');
    expect(res).toEqual(cached);
    expect(prisma.attendance.findUnique).not.toHaveBeenCalled();
  });

  it('should return chronologically sorted timeline with distance and signed URLs', async () => {
    prisma.attendance.findUnique.mockResolvedValue({
      id: 'att-1',
      employeeId: 'emp-1',
      status: 'PRESENT',
      checkInAt: new Date('2026-12-19T04:00:00.000Z'),
      checkInLat: 19.076,
      checkInLng: 72.8777,
      checkInSelfie: 'selfies/emp-1/2026-12-19-checkin.webp',
      checkOutAt: new Date('2026-12-19T12:00:00.000Z'),
      checkOutLat: 19.086,
      checkOutLng: 72.8877,
      checkOutSelfie: 'selfies/emp-1/2026-12-19-checkout.webp',
      deletedAt: null,
      lastLocationAt: new Date('2026-12-19T08:30:00.000Z'),
      locationPings: [
        {
          lat: 19.081,
          lng: 72.882,
          accuracy: 15,
          batteryLevel: 80,
          serverAt: new Date('2026-12-19T08:00:00.000Z'),
        },
      ],
    });

    const timeline = await service.getTimeline(employee, {
      employeeId: 'emp-1',
      date: '2026-12-19',
    });

    expect(timeline.points.map((p) => p.type)).toEqual([
      'CHECK_IN',
      'PING',
      'CHECK_OUT',
    ]);
    expect(timeline.totalDistanceMetres).toBeGreaterThan(1000);
    expect(timeline.lastLocationAt).toEqual(new Date('2026-12-19T08:30:00.000Z'));
    expect(timeline.isCheckedIn).toBe(false);
    expect(timeline.checkInSelfieUrl).toBe('https://signed.example/selfie.webp');
    expect(timeline.checkOutSelfieUrl).toBe('https://signed.example/selfie.webp');
    expect(r2Service.getSignedUrl).toHaveBeenCalledTimes(2);
  });

  it.each([
    [AttendanceStatus.PRESENT, true],
    [AttendanceStatus.ABSENT, false],
  ])('should tell if the shift is still open: %s', async (status, isCheckedIn) => {
    prisma.attendance.findUnique.mockResolvedValue({
      id: 'att-1',
      employeeId: 'emp-1',
      status,
      checkInAt: new Date('2026-12-19T04:00:00.000Z'),
      checkInLat: 19.076,
      checkInLng: 72.8777,
      checkOutAt: null,
      deletedAt: null,
      lastLocationAt: null,
      locationPings: [],
    });

    const timeline = await service.getTimeline(employee, {
      employeeId: 'emp-1',
      date: '2026-12-19',
    });
    expect(timeline.isCheckedIn).toBe(isCheckedIn);
  });

  it('should forbid employee from viewing another employee timeline', async () => {
    await expect(
      service.getTimeline(employee, { employeeId: 'emp-2', date: '2026-12-19' }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('should forbid supervisor from viewing unassigned employee timeline', async () => {
    const supervisor: AuthUser = {
      userId: 'sup-1',
      phone: '+919876543211',
      role: Role.SUPERVISOR,
    };
    prisma.supervisorTeam.findFirst.mockResolvedValue(null);

    await expect(
      service.getTimeline(supervisor, { employeeId: 'emp-99', date: '2026-12-19' }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('should allow HR to view any employee timeline', async () => {
    const hr: AuthUser = {
      userId: 'hr-1',
      phone: '+919876543212',
      role: Role.HR,
    };
    prisma.attendance.findUnique.mockResolvedValue(null);

    const res = await service.getTimeline(hr, {
      employeeId: 'emp-99',
      date: '2026-12-19',
    });
    expect(res.points).toEqual([]);
    expect(res.totalDistanceMetres).toBe(0);
  });

  it('should return empty points and 0 distance for LEAVE attendance with zero coordinates', async () => {
    const hr: AuthUser = { userId: 'hr-1', phone: '+919876543212', role: Role.HR };
    prisma.attendance.findUnique.mockResolvedValue({
      id: 'att-leave-1',
      status: AttendanceStatus.LEAVE,
      checkInLat: 0,
      checkInLng: 0,
      checkInSelfie: 'LEAVE',
      deviceId: 'SYSTEM',
      deletedAt: null,
      locationPings: [],
    });

    const res = await service.getTimeline(hr, { employeeId: 'emp-1', date: '2026-12-21' });
    expect(res.points).toEqual([]);
    expect(res.totalDistanceMetres).toBe(0);
  });

  it('should return no CHECK_IN for SYSTEM-generated leave record', async () => {
    const hr: AuthUser = { userId: 'hr-1', phone: '+919876543212', role: Role.HR };
    prisma.attendance.findUnique.mockResolvedValue({
      id: 'att-leave-2',
      status: AttendanceStatus.PRESENT,
      checkInLat: 0,
      checkInLng: 0,
      checkInSelfie: 'LEAVE',
      deviceId: 'SYSTEM',
      deletedAt: null,
      locationPings: [],
    });

    const res = await service.getTimeline(hr, { employeeId: 'emp-1', date: '2026-12-21' });
    expect(res.points).toEqual([]);
    expect(res.totalDistanceMetres).toBe(0);
  });

  it('should return CHECK_IN, PING, and CHECK_OUT points for genuine PRESENT attendance', async () => {
    const hr: AuthUser = { userId: 'hr-1', phone: '+919876543212', role: Role.HR };
    const t1 = new Date('2026-12-21T04:00:00.000Z');
    const t2 = new Date('2026-12-21T05:00:00.000Z');
    const t3 = new Date('2026-12-21T12:00:00.000Z');
    prisma.attendance.findUnique.mockResolvedValue({
      id: 'att-present-1',
      status: AttendanceStatus.PRESENT,
      checkInLat: 19.1136,
      checkInLng: 72.8697,
      checkInAt: t1,
      checkInAccuracy: 12,
      checkInSelfie: 'selfie-in.jpg',
      checkOutLat: 19.1140,
      checkOutLng: 72.8700,
      checkOutAt: t3,
      checkOutAccuracy: 15,
      checkOutSelfie: 'selfie-out.jpg',
      deviceId: 'device-001',
      deletedAt: null,
      locationPings: [
        { lat: 19.1138, lng: 72.8698, serverAt: t2, accuracy: 10, batteryLevel: 85 },
      ],
    });

    const res = await service.getTimeline(hr, { employeeId: 'emp-1', date: '2026-12-21' });
    expect(res.points.map((p) => p.type)).toEqual(['CHECK_IN', 'PING', 'CHECK_OUT']);
    expect(res.totalDistanceMetres).toBeGreaterThan(0);
  });
});
