import { Reflector } from '@nestjs/core';
import { Role } from '@prisma/client';
import { RolesGuard } from '../../common/guards/roles.guard';
import { AuthService } from './auth.service';

describe('HR & Supervisor Auth and RBAC', () => {
  it('AuthService.login succeeds for HR and SUPERVISOR with deviceId binding', async () => {
    for (const role of [Role.HR, Role.SUPERVISOR]) {
      const mockJwt = {
        sign: jest.fn().mockReturnValue('mock-jwt'),
        verify: jest.fn(),
      } as any;
      const mockConfig = { get: jest.fn(), getOrThrow: jest.fn().mockReturnValue('secret') } as any;
      const mockPrisma = {
        user: {
          findUnique: jest.fn().mockResolvedValue({
            id: `user-${role}`,
            phone: '9999999999',
            passwordHash: 'hashed',
            role,
            isActive: true,
            deletedAt: null,
            deviceId: 'device-uuid-1',
            name: `${role} User`,
            employeeCode: 'EMP001',
            department: 'Ops',
          }),
        },
        refreshToken: { create: jest.fn().mockResolvedValue({}) },
        auditLog: { create: jest.fn().mockResolvedValue({}) },
      } as any;

      jest.spyOn(require('bcrypt'), 'compare').mockResolvedValue(true);
      jest.spyOn(require('bcrypt'), 'hash').mockResolvedValue('hashed-rt');

      const service = new AuthService(mockPrisma, mockJwt, mockConfig);
      const res = await service.login({
        phone: '9999999999',
        password: 'Password@123',
        deviceId: 'device-uuid-1',
      });

      expect(res.user.role).toBe(role);
      expect(res.accessToken).toBe('mock-jwt');
    }
  });

  it('AuthService.logout revokes refresh tokens for HR and SUPERVISOR without clearing deviceId', async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    const mockPrisma = { refreshToken: { updateMany } } as any;
    const service = new AuthService(mockPrisma, {} as any, {} as any);

    await service.logout('user-HR', 'device-uuid-1');
    expect(updateMany).toHaveBeenCalledWith({
      where: { userId: 'user-HR', deviceId: 'device-uuid-1', revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });
  });

  it('RolesGuard blocks HR from ADMIN-only routes and SUPERVISOR from HR/ADMIN routes', () => {
    const reflector = new Reflector();
    const guard = new RolesGuard(reflector);

    const makeCtx = (role: Role, requiredRoles: Role[]) => {
      jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(requiredRoles);
      return {
        getHandler: () => ({}),
        getClass: () => ({}),
        switchToHttp: () => ({
          getRequest: () => ({ user: { role } }),
        }),
      } as any;
    };

    expect(guard.canActivate(makeCtx(Role.HR, [Role.ADMIN]))).toBe(false);
    expect(guard.canActivate(makeCtx(Role.SUPERVISOR, [Role.HR, Role.ADMIN]))).toBe(false);
    expect(guard.canActivate(makeCtx(Role.HR, [Role.HR, Role.ADMIN]))).toBe(true);
    expect(guard.canActivate(makeCtx(Role.SUPERVISOR, [Role.SUPERVISOR]))).toBe(true);
  });
});
