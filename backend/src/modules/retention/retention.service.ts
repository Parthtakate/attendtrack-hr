import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../prisma/prisma.service';
import { R2Service } from '../../common/storage/r2.service';
import { LEAVE_DEVICE_ID } from '../../common/shift';

const DAY_MS = 24 * 60 * 60_000;
/** The first run waits until the server has settled; then once a day. */
const FIRST_RUN_AFTER_MS = 5 * 60_000;
const RUN_EVERY_MS = DAY_MS;
/** Selfies are deleted in small groups so one run never floods the file store. */
const SELFIE_BATCH = 200;
/** Expired or revoked sign-in tokens are of no use to anyone after this. */
const TOKEN_DAYS = 30;

export interface RetentionDays {
  location: number;
  selfie: number;
  keys: number;
}

export interface RetentionResult {
  locationPings: number;
  idempotencyKeys: number;
  refreshTokens: number;
  selfies: number;
}

/**
 * Deletes personal data the privacy notice says is not kept forever:
 * location points, selfies and request keys older than the configured number of days.
 * Attendance, leave and payroll records are never touched.
 */
@Injectable()
export class RetentionService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RetentionService.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly r2Service: R2Service,
    private readonly configService: ConfigService,
  ) {}

  onModuleInit() {
    this.timer = setTimeout(() => {
      void this.run();
      this.timer = setInterval(() => void this.run(), RUN_EVERY_MS);
    }, FIRST_RUN_AFTER_MS);
  }

  onModuleDestroy() {
    clearTimeout(this.timer);
  }

  days(): RetentionDays {
    const read = (key: string, fallback: number) => {
      const n = Number(this.configService.get<string>(key));
      return Number.isFinite(n) && n >= 1 ? Math.floor(n) : fallback;
    };
    return {
      location: read('RETENTION_LOCATION_DAYS', 90),
      selfie: read('RETENTION_SELFIE_DAYS', 180),
      keys: read('RETENTION_KEYS_DAYS', 7),
    };
  }

  async run(now = new Date()): Promise<RetentionResult | undefined> {
    if (this.running) return undefined;
    this.running = true;
    try {
      const result = await this.deleteOldData(now);
      this.logger.log(
        `Retention: deleted ${result.locationPings} location points, ${result.selfies} selfies, ` +
          `${result.idempotencyKeys} request keys, ${result.refreshTokens} old sign-in tokens`,
      );
      return result;
    } catch (err) {
      this.logger.error(`Retention run failed: ${(err as Error).message}`);
      return undefined;
    } finally {
      this.running = false;
    }
  }

  async deleteOldData(now = new Date()): Promise<RetentionResult> {
    const days = this.days();
    const before = (n: number) => new Date(now.getTime() - n * DAY_MS);

    const locationPings = await this.prisma.locationPing.deleteMany({
      where: { serverAt: { lt: before(days.location) } },
    });
    const idempotencyKeys = await this.prisma.idempotencyKey.deleteMany({
      where: { createdAt: { lt: before(days.keys) } },
    });
    const refreshTokens = await this.prisma.refreshToken.deleteMany({
      where: {
        OR: [{ expiresAt: { lt: before(TOKEN_DAYS) } }, { revokedAt: { lt: before(TOKEN_DAYS) } }],
      },
    });
    const selfies = await this.deleteOldSelfies(before(days.selfie));

    return {
      locationPings: locationPings.count,
      idempotencyKeys: idempotencyKeys.count,
      refreshTokens: refreshTokens.count,
      selfies,
    };
  }

  /** Removes the files and blanks the fields, so the record stays but the photo is gone. */
  private async deleteOldSelfies(cutoff: Date): Promise<number> {
    let deleted = 0;
    for (;;) {
      const rows = await this.prisma.attendance.findMany({
        where: {
          date: { lt: cutoff },
          // Leave days are attendance rows made by the server; they hold no photo.
          deviceId: { not: LEAVE_DEVICE_ID },
          OR: [{ checkInSelfie: { not: '' } }, { checkOutSelfie: { not: null } }],
        },
        select: { id: true, checkInSelfie: true, checkOutSelfie: true },
        take: SELFIE_BATCH,
      });
      if (rows.length === 0) return deleted;
      for (const row of rows) {
        for (const key of [row.checkInSelfie, row.checkOutSelfie]) {
          if (key) {
            await this.r2Service.deleteObject(key);
            deleted++;
          }
        }
        await this.prisma.attendance.update({
          where: { id: row.id },
          data: { checkInSelfie: '', checkOutSelfie: null },
        });
      }
      if (rows.length < SELFIE_BATCH) return deleted;
    }
  }
}
