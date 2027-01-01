import { UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { AuthService } from './auth.service';

jest.mock('bcrypt', () => ({ compare: jest.fn().mockResolvedValue(true), hash: jest.fn() }));

describe('AuthService - refresh', () => {
  const PHONE = '+910000000000';
  const DEVICE = 'device-123';

  // Real JWTs with an in-memory token table, so token matching is actually exercised.
  function setup() {
    const user = {
      id: '01MAYWZV7HPEG0PBTNPCYEG6HE',
      phone: PHONE,
      role: 'EMPLOYEE',
      passwordHash: 'hash',
      isActive: true,
      deletedAt: null,
      deviceId: null, // login does not bind a device
    };
    const rows: any[] = [];
    const prisma = {
      user: { findUnique: jest.fn().mockResolvedValue(user) },
      auditLog: { create: jest.fn().mockResolvedValue({}) },
      refreshToken: {
        create: jest.fn(async ({ data }) => rows.push({ revokedAt: null, ...data })),
        updateMany: jest.fn(async ({ where, data }) => {
          const hits = rows.filter(
            (r) =>
              r.userId === where.userId &&
              r.deviceId === where.deviceId &&
              r.revokedAt === null &&
              (where.tokenHash === undefined || r.tokenHash === where.tokenHash) &&
              (where.expiresAt === undefined || r.expiresAt > where.expiresAt.gt),
          );
          hits.forEach((r) => Object.assign(r, data));
          return { count: hits.length };
        }),
      },
    } as any;
    const config = {
      get: () => undefined,
      getOrThrow: (key: string) => `secret-${key}`,
    } as any;
    const service = new AuthService(prisma, new JwtService({}), config);
    const login = (deviceId = DEVICE) =>
      service.login({ phone: PHONE, password: 'irrelevant', deviceId });
    const refresh = (refreshToken: string, deviceId = DEVICE) =>
      service.refresh({ refreshToken, deviceId });
    return { service, user, rows, login, refresh };
  }

  it('refreshes repeatedly when the user has no bound device', async () => {
    const { login, refresh } = setup();
    const first = await login();
    const second = await refresh(first.refreshToken);
    const third = await refresh(second.refreshToken);

    expect(new Set([first, second, third].map((t) => t.refreshToken)).size).toBe(3);
  });

  it('rejects a token that was already used, and keeps the newer one working', async () => {
    const { login, refresh } = setup();
    const first = await login();
    const second = await refresh(first.refreshToken);

    await expect(refresh(first.refreshToken)).rejects.toThrow(UnauthorizedException);
    await expect(refresh(second.refreshToken)).resolves.toHaveProperty('accessToken');
  });

  it('accepts only one of two simultaneous uses of the same token', async () => {
    const { login, refresh } = setup();
    const { refreshToken } = await login();
    const results = await Promise.allSettled([refresh(refreshToken), refresh(refreshToken)]);

    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
  });

  it('does not store the raw token', async () => {
    const { login, rows } = setup();
    const { refreshToken } = await login();

    expect(rows[0].tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(rows[0].tokenHash).not.toContain(refreshToken);
  });

  it('rejects a token issued to a different device', async () => {
    const { login, refresh } = setup();
    const { refreshToken } = await login('other-device');

    await expect(refresh(refreshToken)).rejects.toThrow('Device mismatch');
  });

  it('rejects a token after logout', async () => {
    const { service, user, login, refresh } = setup();
    const { refreshToken } = await login();
    await service.logout(user.id, DEVICE);

    await expect(refresh(refreshToken)).rejects.toThrow(UnauthorizedException);
  });

  it('rejects an inactive user', async () => {
    const { user, login, refresh } = setup();
    const { refreshToken } = await login();
    user.isActive = false;

    await expect(refresh(refreshToken)).rejects.toThrow('User inactive');
  });
});
