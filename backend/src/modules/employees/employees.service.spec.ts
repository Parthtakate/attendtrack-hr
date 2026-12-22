import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { Role } from '@prisma/client';
import { EmployeesService } from './employees.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthUser } from '../../common/decorators/current-user.decorator';

describe('EmployeesService', () => {
  let service: EmployeesService;
  let prisma: {
    user: { findMany: jest.Mock; count: jest.Mock; findUnique: jest.Mock };
    supervisorTeam: { findMany: jest.Mock };
    $transaction: jest.Mock;
  };

  const admin: AuthUser = { userId: 'admin-1', phone: '+919876543213', role: Role.ADMIN };

  const hr: AuthUser = { userId: 'hr-1', phone: '+919876543212', role: Role.HR };
  const employee: AuthUser = { userId: 'emp-1', phone: '+919876543210', role: Role.EMPLOYEE };

  beforeEach(() => {
    prisma = {
      user: { findMany: jest.fn(), count: jest.fn(), findUnique: jest.fn() },
      supervisorTeam: { findMany: jest.fn() },
      $transaction: jest.fn(),
    };
    service = new EmployeesService(prisma as unknown as PrismaService);
  });

  it('should list employees for HR with pagination', async () => {
    prisma.user.findMany.mockResolvedValue([{ id: 'emp-1', name: 'Ravi' }]);
    prisma.user.count.mockResolvedValue(1);

    const res = await service.findAll(hr, { search: 'Ravi', page: 1, limit: 20 });
    expect(res.items).toHaveLength(1);
    expect(res.meta.total).toBe(1);
  });

  it('should forbid EMPLOYEE from listing employees', async () => {
    await expect(service.findAll(employee, {})).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('should throw NotFoundException when employee does not exist', async () => {
    prisma.user.findUnique.mockResolvedValue(null);
    await expect(service.findOne('emp-missing')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('should allow ADMIN to reset device binding, revoke tokens, and log audit', async () => {
    prisma.user.findUnique.mockResolvedValue({
      id: 'emp-1',
      employeeCode: 'EMP-001',
      deletedAt: null,
    });
    const userUpdate = jest.fn().mockResolvedValue({});
    const tokenRevoke = jest.fn().mockResolvedValue({ count: 2 });
    const auditCreate = jest.fn().mockResolvedValue({});
    prisma.$transaction.mockImplementation(async (cb: any) =>
      cb({
        user: { update: userUpdate },
        refreshToken: { updateMany: tokenRevoke },
        auditLog: { create: auditCreate },
      }),
    );

    const res = await service.resetDeviceBinding(admin, 'emp-1', 'Phone lost');
    expect(res).toEqual({ reset: true, employeeId: 'emp-1' });
    expect(userUpdate).toHaveBeenCalledWith({
      where: { id: 'emp-1' },
      data: { deviceId: null },
    });
    expect(tokenRevoke).toHaveBeenCalledTimes(1);
    expect(auditCreate).toHaveBeenCalledTimes(1);
  });

  it('should forbid HR and EMPLOYEE from resetting device binding', async () => {
    await expect(service.resetDeviceBinding(hr, 'emp-1', 'Reason')).rejects.toThrow(
      ForbiddenException,
    );
    await expect(service.resetDeviceBinding(employee, 'emp-2', 'Reason')).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('should forbid ADMIN from resetting their own device binding', async () => {
    await expect(service.resetDeviceBinding(admin, 'admin-1', 'Self')).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('should throw NotFoundException when resetting device binding for missing employee', async () => {
    prisma.user.findUnique.mockResolvedValue(null);
    await expect(service.resetDeviceBinding(admin, 'emp-missing', 'Reason')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('should propagate error and roll back transaction if audit log creation fails during resetDeviceBinding', async () => {
    prisma.user.findUnique.mockResolvedValue({
      id: 'emp-1',
      employeeCode: 'EMP-001',
      deletedAt: null,
    });
    prisma.$transaction.mockImplementation(async (cb: any) =>
      cb({
        user: { update: jest.fn().mockResolvedValue({}) },
        refreshToken: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
        auditLog: { create: jest.fn().mockRejectedValue(new Error('DB failure')) },
      }),
    );

    await expect(
      service.resetDeviceBinding(admin, 'emp-1', 'Phone lost'),
    ).rejects.toThrow('DB failure');
  });
});
