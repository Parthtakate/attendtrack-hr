import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { FieldVisitStatus, Role } from '@prisma/client';
import { FieldVisitsService } from './field-visits.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthUser } from '../../common/decorators/current-user.decorator';

describe('FieldVisitsService', () => {
  let service: FieldVisitsService;
  let prisma: {
    fieldVisit: { findUnique: jest.Mock; findMany: jest.Mock; count: jest.Mock };
    supervisorTeam: { findMany: jest.Mock; findFirst: jest.Mock };
    $transaction: jest.Mock;
  };

  const hr: AuthUser = { userId: 'hr-1', phone: '+919876543212', role: Role.HR };
  const employee: AuthUser = { userId: 'emp-1', phone: '+919876543210', role: Role.EMPLOYEE };
  const supervisor: AuthUser = { userId: 'sup-1', phone: '+919876543211', role: Role.SUPERVISOR };

  beforeEach(() => {
    prisma = {
      fieldVisit: { findUnique: jest.fn(), findMany: jest.fn(), count: jest.fn() },
      supervisorTeam: { findMany: jest.fn(), findFirst: jest.fn() },
      $transaction: jest.fn(),
    };
    service = new FieldVisitsService(prisma as unknown as PrismaService);
  });

  it('should create a field visit and log audit entry', async () => {
    const auditCreate = jest.fn();
    prisma.$transaction.mockImplementation(async (cb) =>
      cb({
        fieldVisit: {
          create: jest.fn().mockResolvedValue({
            id: 'fv-1',
            status: FieldVisitStatus.ASSIGNED,
          }),
        },
        auditLog: { create: auditCreate },
      }),
    );

    const res = await service.create(hr, {
      title: 'Site Inspection',
      purpose: 'Verify warehouse',
      employeeId: 'emp-1',
      visitDate: '2026-12-20',
      scheduledTime: '10:30 AM',
      customerName: 'Acme Corp',
      address: 'Mumbai',
      lat: 19.1136,
      lng: 72.8697,
    });

    expect(res.status).toBe(FieldVisitStatus.ASSIGNED);
    expect(auditCreate).toHaveBeenCalledTimes(1);
  });

  it('should forbid supervisor from viewing unassigned employee visit', async () => {
    prisma.fieldVisit.findUnique.mockResolvedValue({
      id: 'fv-1',
      employeeId: 'emp-99',
      deletedAt: null,
    });
    prisma.supervisorTeam.findFirst.mockResolvedValue(null);

    await expect(service.findOne(supervisor, 'fv-1')).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('should forbid employee from updating another employee visit status', async () => {
    prisma.fieldVisit.findUnique.mockResolvedValue({
      id: 'fv-1',
      employeeId: 'emp-2',
      deletedAt: null,
    });

    await expect(
      service.updateStatus(employee, 'fv-1', { status: FieldVisitStatus.COMPLETED }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('should throw NotFoundException when assigning non-existent visit', async () => {
    prisma.fieldVisit.findUnique.mockResolvedValue(null);

    await expect(
      service.assign(hr, 'fv-missing', { employeeId: 'emp-2' }),
    ).rejects.toThrow(NotFoundException);
  });

  it('should create a field visit without address when valid coordinates are provided', async () => {
    const createMock = jest.fn().mockResolvedValue({
      id: 'fv-2',
      status: FieldVisitStatus.ASSIGNED,
      address: null,
    });
    prisma.$transaction.mockImplementation(async (cb) =>
      cb({
        fieldVisit: { create: createMock },
        auditLog: { create: jest.fn() },
      }),
    );

    const res = await service.create(hr, {
      title: 'Farm Visit',
      purpose: 'Soil check',
      employeeId: 'emp-1',
      visitDate: '2026-12-21',
      scheduledTime: '09:00 AM',
      lat: 19.1136,
      lng: 72.8697,
      locationSource: 'CURRENT_GPS',
    });

    expect(res.id).toBe('fv-2');
    expect(createMock).toHaveBeenCalled();
  });

  it('should reject invalid coordinates on create', async () => {
    await expect(
      service.create(hr, {
        title: 'Invalid',
        purpose: 'Test',
        employeeId: 'emp-1',
        visitDate: '2026-12-21',
        scheduledTime: '09:00 AM',
        lat: 95.0,
        lng: 72.8697,
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('should mark VERIFIED when employee is within geofence and accuracy is good', async () => {
    prisma.fieldVisit.findUnique.mockResolvedValue({
      id: 'fv-1',
      employeeId: 'emp-1',
      deletedAt: null,
      lat: 19.1136,
      lng: 72.8697,
      geofenceRadiusM: 100,
    });
    const updateMock = jest.fn().mockImplementation(async ({ data }) => data);
    prisma.$transaction.mockImplementation(async (cb) =>
      cb({
        fieldVisit: { update: updateMock },
        auditLog: { create: jest.fn() },
      }),
    );

    const res = await service.updateStatus(employee, 'fv-1', {
      status: FieldVisitStatus.IN_PROGRESS,
      lat: 19.1137,
      lng: 72.8697,
      accuracy: 15,
    });

    expect(res.verificationStatus).toBe('VERIFIED');
    expect(res.checkInDistanceM).toBeLessThan(100);
  });

  it('should mark LOW_CONFIDENCE when GPS accuracy is poor even if inside geofence', async () => {
    prisma.fieldVisit.findUnique.mockResolvedValue({
      id: 'fv-1',
      employeeId: 'emp-1',
      deletedAt: null,
      lat: 19.1136,
      lng: 72.8697,
      geofenceRadiusM: 100,
    });
    const updateMock = jest.fn().mockImplementation(async ({ data }) => data);
    prisma.$transaction.mockImplementation(async (cb) =>
      cb({
        fieldVisit: { update: updateMock },
        auditLog: { create: jest.fn() },
      }),
    );

    const res = await service.updateStatus(employee, 'fv-1', {
      status: FieldVisitStatus.IN_PROGRESS,
      lat: 19.1136,
      lng: 72.8697,
      accuracy: 150,
    });

    expect(res.verificationStatus).toBe('LOW_CONFIDENCE');
  });

  it('should mark OUTSIDE_GEOFENCE when employee is far from destination', async () => {
    prisma.fieldVisit.findUnique.mockResolvedValue({
      id: 'fv-1',
      employeeId: 'emp-1',
      deletedAt: null,
      lat: 19.1136,
      lng: 72.8697,
      geofenceRadiusM: 100,
    });
    const updateMock = jest.fn().mockImplementation(async ({ data }) => data);
    prisma.$transaction.mockImplementation(async (cb) =>
      cb({
        fieldVisit: { update: updateMock },
        auditLog: { create: jest.fn() },
      }),
    );

    const res = await service.updateStatus(employee, 'fv-1', {
      status: FieldVisitStatus.IN_PROGRESS,
      lat: 19.1236,
      lng: 72.8697,
      accuracy: 10,
    });

    expect(res.verificationStatus).toBe('OUTSIDE_GEOFENCE');
  });

  it('should return existing visit for duplicate offline idempotencyKey', async () => {
    const existing = {
      id: 'fv-1',
      employeeId: 'emp-1',
      deletedAt: null,
      lastIdempotencyKey: 'sync-key-123',
      verificationStatus: 'VERIFIED',
    };
    prisma.fieldVisit.findUnique.mockResolvedValue(existing);

    const res = await service.updateStatus(employee, 'fv-1', {
      status: FieldVisitStatus.COMPLETED,
      idempotencyKey: 'sync-key-123',
    });

    expect(res).toBe(existing);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('should allow HR to approve GPS exception with audit log', async () => {
    prisma.fieldVisit.findUnique.mockResolvedValue({
      id: 'fv-1',
      employeeId: 'emp-1',
      deletedAt: null,
      verificationStatus: 'PENDING_REVIEW',
    });
    const auditCreate = jest.fn();
    prisma.$transaction.mockImplementation(async (cb) =>
      cb({
        fieldVisit: {
          update: jest.fn().mockResolvedValue({
            id: 'fv-1',
            verificationStatus: 'VERIFIED',
          }),
        },
        auditLog: { create: auditCreate },
      }),
    );

    const res = await service.reviewException(hr, 'fv-1', {
      decision: 'APPROVED',
      note: 'Verified with customer call',
    });

    expect(res.verificationStatus).toBe('VERIFIED');
    expect(auditCreate).toHaveBeenCalledTimes(1);
  });
});
