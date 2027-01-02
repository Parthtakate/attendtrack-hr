import { InternalServerErrorException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as fs from 'fs/promises';
import * as path from 'path';
import { R2Service } from './r2.service';

describe('R2Service', () => {
  const createConfig = (env: Record<string, string | undefined>) =>
    ({
      get: jest.fn((key: string) => env[key]),
    }) as unknown as ConfigService;

  afterEach(async () => {
    await fs.rm(path.resolve(process.cwd(), '.local-storage'), {
      recursive: true,
      force: true,
    });
  });

  it('should use local-dev private storage fallback when R2 is not configured in development', async () => {
    const service = new R2Service(createConfig({ NODE_ENV: 'development' }));
    const key = 'selfies/emp-dev/2026-12-20-checkin.webp';

    const returnedKey = await service.uploadWebp(key, Buffer.from('webp-bytes'));
    expect(returnedKey).toBe(key);

    const saved = await fs.readFile(path.resolve(process.cwd(), '.local-storage', key));
    expect(saved.toString()).toBe('webp-bytes');

    const url = await service.getSignedUrl(key);
    expect(url).toBe(`local-dev://${key}`);

    await service.deleteObject(key);
  });

  it('should throw InternalServerErrorException in production when R2 is not configured', async () => {
    const service = new R2Service(createConfig({ NODE_ENV: 'production' }));

    await expect(
      service.uploadWebp('selfies/emp-1/2026-12-20-checkin.webp', Buffer.from('x')),
    ).rejects.toThrow(InternalServerErrorException);
  });

  it('should initialize S3Client from a custom endpoint (Supabase Storage) without an account id', () => {
    const service = new R2Service(
      createConfig({
        NODE_ENV: 'production',
        R2_ENDPOINT: 'https://proj-ref.storage.supabase.co/storage/v1/s3',
        R2_REGION: 'ap-south-1',
        R2_ACCESS_KEY_ID: 'key-1',
        R2_SECRET_ACCESS_KEY: 'sec-1',
        R2_BUCKET_NAME: 'attendtrack-private',
      }),
    );
    expect(service).toBeDefined();
    // Configured remote storage must not fall back to local files in production.
    expect((service as unknown as { client: unknown }).client).not.toBeNull();
  });

  it('should initialize S3Client when R2 credentials are configured', () => {
    const service = new R2Service(
      createConfig({
        NODE_ENV: 'production',
        R2_ACCOUNT_ID: 'acc-1',
        R2_ACCESS_KEY_ID: 'key-1',
        R2_SECRET_ACCESS_KEY: 'sec-1',
        R2_BUCKET_NAME: 'attendtrack-private',
      }),
    );
    expect(service).toBeDefined();
  });
});
