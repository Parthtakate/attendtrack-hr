import { UnauthorizedException } from '@nestjs/common';
import { AuthService } from './auth.service';

describe('AuthService - Device Binding on Refresh', () => {
  it('throws UnauthorizedException when user.deviceId does not match dto.deviceId', async () => {
    const mockJwtService = {
      verify: jest.fn().mockReturnValue({ sub: 'user-1', jti: 'jti-1' }),
    } as any;
    const mockPrisma = {
      refreshToken: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'rt-1', tokenHash: '$2b$10$dummyhash' },
        ]),
      },
      user: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'user-1',
          isActive: true,
          deletedAt: null,
          deviceId: null,
        }),
      },
    } as any;

    const mockConfigService = {
      get: jest.fn().mockReturnValue('test-secret'),
    } as any;

    const service = new AuthService(mockPrisma, mockJwtService, mockConfigService);
    jest.spyOn(require('bcrypt'), 'compare').mockResolvedValue(true);

    await expect(
      service.refresh({ refreshToken: 'valid-token', deviceId: 'device-123' }),
    ).rejects.toThrow(UnauthorizedException);
  });
});
