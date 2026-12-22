import { Role } from '@prisma/client';
import { AppConfigService, compareSemver } from './app-config.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthUser } from '../../common/decorators/current-user.decorator';

describe('AppConfigService', () => {
  let service: AppConfigService;
  let prisma: {
    appConfig: { findUnique: jest.Mock };
    $transaction: jest.Mock;
  };

  const admin: AuthUser = { userId: 'adm-1', phone: '+919876543200', role: Role.ADMIN };

  beforeEach(() => {
    prisma = {
      appConfig: { findUnique: jest.fn() },
      $transaction: jest.fn(),
    };
    service = new AppConfigService(prisma as unknown as PrismaService);
  });

  it('should compare semver versions accurately', () => {
    expect(compareSemver('1.0.0', '1.2.0')).toBe(-1);
    expect(compareSemver('1.2.0', '1.2.0')).toBe(0);
    expect(compareSemver('2.0.0', '1.9.9')).toBe(1);
  });

  it('should flag updateRequired=true when currentVersion < minAndroidVersion', async () => {
    prisma.appConfig.findUnique.mockResolvedValue({
      minAndroidVersion: '1.2.0',
      forceUpdateMessage: 'Update now',
    });

    const res = await service.getAppVersion('1.1.0');
    expect(res.updateRequired).toBe(true);
    expect(res.minAndroidVersion).toBe('1.2.0');
  });

  it('should flag updateRequired=false when currentVersion >= minAndroidVersion', async () => {
    prisma.appConfig.findUnique.mockResolvedValue({
      minAndroidVersion: '1.2.0',
      forceUpdateMessage: 'Update now',
    });

    const res = await service.getAppVersion('1.2.0');
    expect(res.updateRequired).toBe(false);
  });

  it('should update app_config and write audit log', async () => {
    const auditCreate = jest.fn();
    prisma.$transaction.mockImplementation(async (cb) =>
      cb({
        appConfig: {
          upsert: jest.fn().mockResolvedValue({
            id: 'default',
            minAndroidVersion: '1.3.0',
            forceUpdateMessage: 'Mandatory v1.3.0',
          }),
        },
        auditLog: { create: auditCreate },
      }),
    );

    const res = await service.updateAppVersion(admin, {
      minAndroidVersion: '1.3.0',
      forceUpdateMessage: 'Mandatory v1.3.0',
    });
    expect(res.minAndroidVersion).toBe('1.3.0');
    expect(auditCreate).toHaveBeenCalledTimes(1);
  });
});
