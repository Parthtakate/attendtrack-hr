import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma, Role } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { FcmService } from '../../common/notifications/fcm.service';
import { MAX_SHIFT_MS, OPEN_STATUSES } from '../../common/shift';

const MINUTE_MS = 60_000;
/** Phones send their location every 30 minutes: two missed ones, plus a margin. */
const ALERT_AFTER_MS = 70 * MINUTE_MS;
const CHECK_EVERY_MS = 10 * MINUTE_MS;
/** After a server outage, every phone first gets the time to send its next location. */
const FIRST_CHECK_AFTER_MS = 40 * MINUTE_MS;

function formatIstTime(date: Date): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

/** Finds checked-in employees whose phone stopped sending its location. */
@Injectable()
export class LocationAlertService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(LocationAlertService.name);
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly fcmService: FcmService,
  ) {}

  onModuleInit() {
    this.timer = setTimeout(() => {
      void this.checkMissingLocations();
      this.timer = setInterval(() => void this.checkMissingLocations(), CHECK_EVERY_MS);
    }, FIRST_CHECK_AFTER_MS);
  }

  onModuleDestroy() {
    clearTimeout(this.timer);
  }

  async checkMissingLocations(now = new Date()): Promise<void> {
    const cutoff = new Date(now.getTime() - ALERT_AFTER_MS);
    const oldestCheckIn = new Date(now.getTime() - MAX_SHIFT_MS);
    const isMissing: Prisma.AttendanceWhereInput = {
      deletedAt: null,
      checkOutAt: null,
      // HR closes a day with another status: the phone then stops sending.
      status: { in: OPEN_STATUSES },
      locationAlertAt: null,
      // Approved leave is stored as attendance too.
      deviceId: { not: 'SYSTEM' },
      checkInAt: { gte: oldestCheckIn, lte: cutoff },
      OR: [{ lastLocationAt: null }, { lastLocationAt: { lte: cutoff } }],
    };

    try {
      await this.prisma.attendance.updateMany({
        where: { locationAlertAt: { not: null }, checkInAt: { lt: oldestCheckIn } },
        data: { locationAlertAt: null },
      });

      const shifts = await this.prisma.attendance.findMany({
        where: { ...isMissing, employee: { isActive: true, deletedAt: null } },
        select: {
          id: true,
          checkInAt: true,
          lastLocationAt: true,
          employee: {
            select: {
              id: true,
              name: true,
              fcmToken: true,
              memberOfTeams: {
                where: {
                  removedAt: null,
                  supervisor: {
                    isActive: true,
                    deletedAt: null,
                    role: { not: Role.EMPLOYEE },
                  },
                },
                select: { supervisor: { select: { fcmToken: true } } },
              },
            },
          },
        },
      });

      for (const { id, employee, ...shift } of shifts) {
        // Checked again while saving: a location may have arrived in the meantime, or
        // another copy of the server may have sent this alert already.
        const { count } = await this.prisma.attendance.updateMany({
          where: { id, ...isMissing },
          data: { locationAlertAt: now },
        });
        if (count === 0) continue;

        const since = formatIstTime(shift.lastLocationAt ?? shift.checkInAt);
        this.logger.warn(`No location received: employee=${employee.id} since=${since}`);

        const reviewers = employee.memberOfTeams.length
          ? employee.memberOfTeams.map((team) => team.supervisor)
          : await this.prisma.user.findMany({
              where: {
                role: Role.HR,
                isActive: true,
                deletedAt: null,
                fcmToken: { not: null },
                id: { not: employee.id },
              },
              select: { fcmToken: true },
            });
        await this.send(reviewers, `${employee.name}: no location received since ${since}`, id);
        await this.send([employee], 'Open AttendTrack to resume location tracking.', id);
      }
    } catch (err) {
      // The next check tries again.
      this.logger.error(
        'Check for missing locations failed',
        err instanceof Error ? err.stack : String(err),
      );
    }
  }

  private async send(users: { fcmToken: string | null }[], body: string, attendanceId: string) {
    const tokens = users.map((u) => u.fcmToken).filter((t): t is string => Boolean(t));
    await this.fcmService.sendToTokens(tokens, 'No Location Received', body, { attendanceId });
  }
}
