import { Injectable, InternalServerErrorException, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as fs from 'fs/promises';
import * as path from 'path';
import {
  S3Client,
  PutObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

@Injectable()
export class R2Service {
  private readonly logger = new Logger(R2Service.name);
  private readonly client: S3Client | null;
  private readonly bucket: string;
  private readonly isProduction: boolean;
  private readonly localStorageRoot: string;

  constructor(private readonly configService: ConfigService) {
    const accountId = this.configService.get<string>('R2_ACCOUNT_ID');
    const customEndpoint = this.configService.get<string>('R2_ENDPOINT');
    const accessKeyId = this.configService.get<string>('R2_ACCESS_KEY_ID');
    const secretAccessKey = this.configService.get<string>('R2_SECRET_ACCESS_KEY');
    this.bucket = this.configService.get<string>('R2_BUCKET_NAME') ?? 'attendtrack-private';
    this.isProduction = this.configService.get<string>('NODE_ENV') === 'production';
    this.localStorageRoot = path.resolve(process.cwd(), '.local-storage');

    const endpoint =
      customEndpoint || (accountId ? `https://${accountId}.r2.cloudflarestorage.com` : undefined);
    if (endpoint && accessKeyId && secretAccessKey) {
      this.client = new S3Client({
        region: this.configService.get<string>('R2_REGION') || 'auto',
        endpoint,
        // Supabase Storage and most non-R2 S3 services only answer path-style requests.
        forcePathStyle: Boolean(customEndpoint),
        credentials: {
          accessKeyId,
          secretAccessKey,
        },
      });
    } else {
      this.client = null;
      this.logger.warn(
        this.isProduction
          ? 'Cloudflare R2 credentials not configured in production; R2 operations will fail.'
          : 'Cloudflare R2 credentials not configured; using local-dev private storage fallback (.local-storage).',
      );
    }
  }

  async uploadWebp(key: string, buffer: Buffer): Promise<string> {
    return this.uploadObject(key, buffer, 'image/webp');
  }

  async uploadPdf(key: string, buffer: Buffer): Promise<string> {
    return this.uploadObject(key, buffer, 'application/pdf');
  }

  private async uploadObject(key: string, buffer: Buffer, contentType: string): Promise<string> {
    if (!this.client) {
      if (this.isProduction) {
        throw new InternalServerErrorException('R2 storage is not configured');
      }
      const targetPath = path.resolve(this.localStorageRoot, key);
      await fs.mkdir(path.dirname(targetPath), { recursive: true });
      await fs.writeFile(targetPath, buffer);
      return key;
    }

    try {
      await this.client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: key,
          Body: buffer,
          ContentType: contentType,
        }),
      );
      return key;
    } catch (err) {
      this.logger.error(`R2 upload failed for key=${key}`, err instanceof Error ? err.stack : String(err));
      throw new InternalServerErrorException('Failed to upload file to storage');
    }
  }

  async deleteObject(key: string): Promise<void> {
    if (!this.client) {
      if (!this.isProduction) {
        const targetPath = path.resolve(this.localStorageRoot, key);
        await fs.rm(targetPath, { force: true }).catch(() => undefined);
      }
      return;
    }

    try {
      await this.client.send(
        new DeleteObjectCommand({
          Bucket: this.bucket,
          Key: key,
        }),
      );
    } catch (err) {
      this.logger.error(`R2 cleanup failed for key=${key}`, err instanceof Error ? err.stack : String(err));
    }
  }

  async getSignedUrl(key: string, expiresInSeconds = 3600): Promise<string> {
    if (!this.client) {
      if (this.isProduction) {
        throw new InternalServerErrorException('R2 storage is not configured');
      }
      return `local-dev://${key}`;
    }

    try {
      const command = new GetObjectCommand({
        Bucket: this.bucket,
        Key: key,
      });
      return await getSignedUrl(this.client, command, { expiresIn: expiresInSeconds });
    } catch (err) {
      this.logger.error(`R2 signed URL failed for key=${key}`, err instanceof Error ? err.stack : String(err));
      throw new InternalServerErrorException('Failed to generate signed URL');
    }
  }
}
