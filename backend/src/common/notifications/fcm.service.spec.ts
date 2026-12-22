import { ConfigService } from '@nestjs/config';
import { FcmService } from './fcm.service';

describe('FcmService', () => {
  it('should skip sending when tokens array is empty or invalid', async () => {
    const config = { get: jest.fn().mockReturnValue(undefined) } as unknown as ConfigService;
    const service = new FcmService(config);
    await expect(service.sendToTokens(['', '   '], 'Title', 'Body')).resolves.toBeUndefined();
  });

  it('should handle unconfigured FCM gracefully without throwing', async () => {
    const config = { get: jest.fn().mockReturnValue(undefined) } as unknown as ConfigService;
    const service = new FcmService(config);
    await expect(
      service.sendToTokens(['valid-token-1'], 'Title', 'Body', { key: 'val' }),
    ).resolves.toBeUndefined();
  });
});
