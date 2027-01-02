import {
  Injectable,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  Logger,
} from '@nestjs/common';
import {
  AttendanceStatus,
  HalfDaySession,
  LeaveStatus,
  Prisma,
  Role,
} from '@prisma/client';
import { ulid } from 'ulid';
import { PrismaService } from '../../prisma/prisma.service';
import { R2Service } from '../../common/storage/r2.service';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { LEAVE_DEVICE_ID, MAX_SHIFT_MS, OPEN_STATUSES, workedStatus } from '../../common/shift';
import { parseDateOnly } from '../../common/date-only';
import { finalizedPayrollMonths, waitForPayrollMonth } from '../../common/payroll-period';
import {
  CheckInDto,
  CheckOutDto,
  AttendanceQueryDto,
  ManualAttendanceUpdateDto,
} from './dto/attendance.dto';

const HOUR_MS = 3600000;

function getIstDateString(date: Date): string {
  // Format YYYY-MM-DD in Asia/Kolkata
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

export function evaluateLateArrival(
  checkInAt: Date,
  shiftStartTime: string,
  graceMinutes: number,
  timeZone = 'Asia/Kolkata',
): { isLate: boolean; lateMinutes: number } {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(checkInAt);

  const hour = parseInt(parts.find((p) => p.type === 'hour')?.value ?? '0', 10);
  const minute = parseInt(parts.find((p) => p.type === 'minute')?.value ?? '0', 10);
  const actualMin = hour * 60 + minute;

  const [sh, sm] = shiftStartTime.split(':').map((n) => parseInt(n, 10) || 0);
  const graceEndMin = sh * 60 + sm + graceMinutes;

  if (actualMin <= graceEndMin) {
    return { isLate: false, lateMinutes: 0 };
  }
  return { isLate: true, lateMinutes: actualMin - graceEndMin };
}

const justRecorded = () =>
  new ConflictException({
    code: 'ATTENDANCE_DUPLICATE',
    message: 'Attendance or leave was just recorded for today. Please refresh',
  });

const checkOutRefused = () =>
  new ConflictException({
    code: 'CHECK_OUT_NOT_ALLOWED',
    message: 'This attendance was already changed. Please ask HR',
  });

@Injectable()
export class AttendanceService {
  private readonly logger = new Logger(AttendanceService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly r2Service: R2Service,
  ) {}

  async checkIn(
    user: AuthUser,
    dto: CheckInDto,
    file: Express.Multer.File | undefined,
    idempotencyKey?: string,
    ipAddress?: string,
  ) {
    if (!file || !file.buffer || file.buffer.length === 0) {
      throw new BadRequestException('Selfie image is required');
    }

    if (dto.accuracy > 100) {
      throw new BadRequestException('GPS accuracy must be 100 metres or better');
    }

    // The key is stored per person, so nobody gets another person's stored answer.
    const storedKey = idempotencyKey ? `${user.userId}:${idempotencyKey}` : undefined;
    if (storedKey) {
      const existing = await this.prisma.idempotencyKey.findUnique({
        where: { key: storedKey },
      });
      if (existing) {
        return existing.response;
      }
    }

    const dbUser = await this.prisma.user.findUnique({
      where: { id: user.userId },
      include: { shift: true },
    });

    if (!dbUser || dbUser.deletedAt || !dbUser.isActive) {
      throw new ForbiddenException('Account is inactive');
    }

    if (dbUser.deviceId && dbUser.deviceId !== dto.deviceId) {
      throw new ForbiddenException('Device binding mismatch');
    }

    const now = new Date();
    const dateStr = getIstDateString(now);
    const attendanceDate = new Date(`${dateStr}T00:00:00.000Z`);

    const duplicate = await this.prisma.attendance.findUnique({
      where: {
        employeeId_date: {
          employeeId: user.userId,
          date: attendanceDate,
        },
      },
    });

    // Leave that was rejected after all leaves an absent day; the employee can still come in.
    const isRejectedLeave =
      duplicate?.deviceId === LEAVE_DEVICE_ID &&
      duplicate.status !== AttendanceStatus.LEAVE;
    if (duplicate && !duplicate.deletedAt && !isRejectedLeave) {
      throw new ConflictException({
        code: 'ATTENDANCE_DUPLICATE',
        message: 'Attendance already recorded for today',
      });
    }

    const halfDayLeave = await this.halfDayLeaveOn(this.prisma, user.userId, attendanceDate);
    if (halfDayLeave.length > 1) {
      throw new ConflictException({
        code: 'ON_LEAVE',
        message: 'You are on leave today',
      });
    }

    const effectiveAssignment = await this.prisma.shiftAssignment.findFirst({
      where: {
        employeeId: user.userId,
        isActive: true,
        effectiveFrom: { lte: attendanceDate },
        OR: [
          { effectiveTo: null },
          { effectiveTo: { gte: attendanceDate } },
        ],
      },
      orderBy: { effectiveFrom: 'desc' },
      include: { shift: true },
    });

    const activeShift = effectiveAssignment?.shift ?? dbUser.shift ?? null;
    // After leave in the first half, the start of the shift says nothing about being late.
    const { isLate, lateMinutes } = activeShift && halfDayLeave[0] !== HalfDaySession.FIRST_HALF
      ? evaluateLateArrival(now, activeShift.startTime, activeShift.graceMinutes)
      : { isLate: false, lateMinutes: 0 };

    const fraudFlags: Prisma.InputJsonObject = activeShift
      ? {}
      : { missingShift: true };

    let officeLocationId: string | undefined;
    let checkInDistanceM: number | undefined;
    let geofenceStatus: string | undefined;

    // Field staff (geofenceExempt) may check in anywhere; their distance to the office is not checked.
    const activeOffices =
      this.prisma.officeLocation && !dbUser.geofenceExempt
        ? await this.prisma.officeLocation.findMany({
            where: { isActive: true },
          })
        : [];

    if (activeOffices.length > 0) {
      const toRad = (d: number) => (d * Math.PI) / 180;
      const haversine = (lat1: number, lng1: number, lat2: number, lng2: number) => {
        const R = 6371000;
        const dLat = toRad(lat2 - lat1);
        const dLng = toRad(lng2 - lng1);
        const a =
          Math.sin(dLat / 2) ** 2 +
          Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
        return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
      };

      let nearest = activeOffices[0];
      let minDist = haversine(dto.lat, dto.lng, Number(nearest.lat), Number(nearest.lng));
      for (const off of activeOffices.slice(1)) {
        const d = haversine(dto.lat, dto.lng, Number(off.lat), Number(off.lng));
        if (d < minDist) {
          minDist = d;
          nearest = off;
        }
      }

      officeLocationId = nearest.id;
      checkInDistanceM = minDist;
      if (minDist > nearest.radiusMeters) {
        throw new BadRequestException(
          `Outside office geofence (${Math.round(minDist)}m from ${nearest.name}, allowed ${nearest.radiusMeters}m). Please move closer to the office. Field staff can ask HR to allow check-in anywhere.`,
        );
      }
      geofenceStatus = 'INSIDE_GEOFENCE';
    }

    const selfieKey = `selfies/${user.userId}/${dateStr}-checkin.webp`;
    await this.r2Service.uploadWebp(selfieKey, file.buffer);

    try {
      const attendance = await this.prisma.$transaction(async (tx) => {
        // Leave that is being approved right now locks the employee, so this waits for it.
        await tx.$queryRaw`SELECT 1 FROM "users" WHERE "id" = ${user.userId} FOR KEY SHARE`;
        const leaveNow = await this.halfDayLeaveOn(tx, user.userId, attendanceDate);
        if (leaveNow.join() !== halfDayLeave.join()) throw justRecorded();
        const checkInData = {
          employeeId: user.userId,
          date: attendanceDate,
          checkInAt: now,
          checkInLat: new Prisma.Decimal(dto.lat),
          checkInLng: new Prisma.Decimal(dto.lng),
          checkInSelfie: selfieKey,
          deviceId: dto.deviceId,
          fraudFlags,
          status: isLate ? AttendanceStatus.LATE : AttendanceStatus.PRESENT,
          lateMinutes,
          lastLocationAt: null,
          locationAlertAt: null,
          deletedAt: null,
        };
        const created = duplicate
          ? await tx.attendance.update({
              where: { id: duplicate.id, updatedAt: duplicate.updatedAt },
              data: checkInData,
            })
          : await tx.attendance.create({
              data: {
                id: ulid(),
                ...checkInData,
              },
            });

        await tx.auditLog.create({
          data: {
            id: ulid(),
            userId: user.userId,
            role: user.role,
            action: 'CHECK_IN',
            module: 'ATTENDANCE',
            targetId: created.id,
            meta: { date: dateStr, accuracy: dto.accuracy },
            ipAddress,
          },
        });

        if (storedKey) {
          await tx.idempotencyKey.create({
            data: {
              key: storedKey,
              endpoint: 'POST /api/v1/attendance/check-in',
              statusCode: 201,
              response: {
                id: created.id,
                date: dateStr,
                checkInAt: created.checkInAt,
                status: created.status,
              },
            },
          });
        }

        return created;
      });

      this.logger.log(`Check-in recorded: employee=${user.userId} attendance=${attendance.id}`);

      return {
        id: attendance.id,
        date: dateStr,
        checkInAt: attendance.checkInAt,
        status: attendance.status,
      };
    } catch (err) {
      // A check-in that was faster may use the same file; only delete a file nobody points at.
      const current = await this.prisma.attendance.findFirst({
        where: { employeeId: user.userId, date: attendanceDate, checkInSelfie: selfieKey, deletedAt: null },
        select: { id: true },
      });
      if (!current) await this.r2Service.deleteObject(selfieKey);
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        (err.code === 'P2002' || err.code === 'P2025')
      ) {
        throw justRecorded();
      }
      throw err;
    }
  }

  async checkOut(
    user: AuthUser,
    attendanceId: string,
    dto: CheckOutDto,
    file: Express.Multer.File | undefined,
    idempotencyKey?: string,
    ipAddress?: string,
  ) {
    if (!file || !file.buffer || file.buffer.length === 0) {
      throw new BadRequestException('Checkout selfie image is required');
    }

    if (dto.accuracy > 100) {
      throw new BadRequestException('GPS accuracy must be 100 metres or better');
    }

    const storedKey = idempotencyKey ? `${user.userId}:${idempotencyKey}` : undefined;
    if (storedKey) {
      const existing = await this.prisma.idempotencyKey.findUnique({
        where: { key: storedKey },
      });
      if (existing) {
        return existing.response;
      }
    }

    const attendance = await this.prisma.attendance.findUnique({
      where: { id: attendanceId },
    });

    if (
      !attendance ||
      attendance.deletedAt ||
      attendance.employeeId !== user.userId ||
      // Leave must not turn into a worked day.
      attendance.deviceId === LEAVE_DEVICE_ID
    ) {
      throw new NotFoundException('Open attendance record not found');
    }

    if (attendance.checkOutAt) {
      throw new ConflictException({
        code: 'ALREADY_CHECKED_OUT',
        message: 'Attendance already checked out',
      });
    }
    if (!OPEN_STATUSES.includes(attendance.status)) throw checkOutRefused();

    const now = new Date();
    // The same limit as in getTodayState. Checking out days later would turn a forgotten
    // check-out into a full day; HR adds the real time instead.
    if (
      getIstDateString(now) > getIstDateString(attendance.date) &&
      now.getTime() - attendance.checkInAt.getTime() > MAX_SHIFT_MS
    ) {
      throw new ConflictException({
        code: 'CHECK_OUT_MISSED',
        message: 'This check-out was missed. Please ask HR to add it',
      });
    }
    const dateStr = getIstDateString(attendance.date);
    const selfieKey = `selfies/${user.userId}/${dateStr}-checkout.webp`;

    await this.r2Service.uploadWebp(selfieKey, file.buffer);

    const workDurationMin = Math.max(
      0,
      Math.floor((now.getTime() - attendance.checkInAt.getTime()) / 60000),
    );
    const status = workedStatus(workDurationMin);

    try {
      const updated = await this.prisma.$transaction(async (tx) => {
        // Checked again here, because HR or a second check-out can come in between.
        const { count } = await tx.attendance.updateMany({
          where: {
            id: attendanceId,
            checkOutAt: null,
            deletedAt: null,
            status: { in: OPEN_STATUSES },
          },
          data: {
            checkOutAt: now,
            checkOutLat: new Prisma.Decimal(dto.lat),
            checkOutLng: new Prisma.Decimal(dto.lng),
            checkOutSelfie: selfieKey,
            workDurationMin,
            status,
            locationAlertAt: null,
          },
        });
        if (count !== 1) throw checkOutRefused();
        const record = await tx.attendance.findUniqueOrThrow({ where: { id: attendanceId } });

        await tx.auditLog.create({
          data: {
            id: ulid(),
            userId: user.userId,
            role: user.role,
            action: 'CHECK_OUT',
            module: 'ATTENDANCE',
            targetId: record.id,
            meta: { workDurationMin, status, accuracy: dto.accuracy },
            ipAddress,
          },
        });

        if (storedKey) {
          await tx.idempotencyKey.create({
            data: {
              key: storedKey,
              endpoint: `PATCH /api/v1/attendance/${attendanceId}/check-out`,
              statusCode: 200,
              response: {
                id: record.id,
                checkOutAt: record.checkOutAt,
                workDurationMin: record.workDurationMin,
                status: record.status,
              },
            },
          });
        }

        return record;
      });

      this.logger.log(`Check-out recorded: employee=${user.userId} attendance=${updated.id}`);

      return {
        id: updated.id,
        checkOutAt: updated.checkOutAt,
        workDurationMin: updated.workDurationMin,
        status: updated.status,
      };
    } catch (err) {
      // A check-out that was faster uses the same file.
      const current = await this.prisma.attendance.findUnique({ where: { id: attendanceId } });
      if (current?.checkOutSelfie !== selfieKey) await this.r2Service.deleteObject(selfieKey);
      throw err;
    }
  }

  async findAll(user: AuthUser, query: AttendanceQueryDto) {
    const where: Prisma.AttendanceWhereInput = { deletedAt: null };

    if (user.role === Role.EMPLOYEE) {
      if (query.employeeId && query.employeeId !== user.userId) {
        throw new ForbiddenException('Employees can only view their own attendance');
      }
      where.employeeId = user.userId;
    } else if (user.role === Role.SUPERVISOR && query.employeeId === user.userId) {
      where.employeeId = user.userId;
    } else if (user.role === Role.SUPERVISOR) {
      const team = await this.prisma.supervisorTeam.findMany({
        where: { supervisorId: user.userId, removedAt: null },
        select: { employeeId: true },
      });
      const teamIds = team.map((t) => t.employeeId);

      if (query.employeeId) {
        if (!teamIds.includes(query.employeeId)) {
          throw new ForbiddenException('Employee is not in your assigned team');
        }
        where.employeeId = query.employeeId;
      } else {
        where.employeeId = { in: teamIds };
      }
    } else {
      // HR or ADMIN
      if (query.employeeId) {
        where.employeeId = query.employeeId;
      }
    }

    if (query.date) {
      where.date = parseDateOnly(query.date);
    } else if (query.month && query.year) {
      const start = new Date(Date.UTC(query.year, query.month - 1, 1));
      const end = new Date(Date.UTC(query.year, query.month, 1));
      where.date = { gte: start, lt: end };
    }

    if (query.missedCheckOut) {
      where.checkOutAt = null;
      where.deviceId = { not: LEAVE_DEVICE_ID };
      where.checkInAt = { lt: new Date(Date.now() - MAX_SHIFT_MS) };
    }

    const skip = (query.page - 1) * query.limit;

    const [items, total] = await Promise.all([
      this.prisma.attendance.findMany({
        where,
        // Missing locations first, because the app only loads the first page.
        orderBy: query.missedCheckOut
          ? { date: 'desc' }
          : [{ locationAlertAt: { sort: 'desc', nulls: 'last' } }, { date: 'desc' }],
        skip,
        take: query.limit,
        select: {
          id: true,
          employeeId: true,
          employee: {
            select: {
              id: true,
              name: true,
              employeeCode: true,
              department: true,
            },
          },
          date: true,
          checkInAt: true,
          checkOutAt: true,
          checkInLat: true,
          checkInLng: true,
          checkOutLat: true,
          checkOutLng: true,
          status: true,
          workDurationMin: true,
          fraudFlags: true,
          lastLocationAt: true,
          locationAlertAt: true,
        },
      }),
      this.prisma.attendance.count({ where }),
    ]);

    return {
      items: items.map(({ lastLocationAt, locationAlertAt, ...item }) => ({
        ...item,
        noLocationSince: locationAlertAt ? (lastLocationAt ?? item.checkInAt) : null,
      })),
      meta: {
        total,
        page: query.page,
        limit: query.limit,
        totalPages: Math.ceil(total / query.limit),
      },
    };
  }

  async getTodayState(user: AuthUser) {
    const now = new Date();
    const todayStr = getIstDateString(now);
    const todayDate = new Date(`${todayStr}T00:00:00.000Z`);

    // Check today's record first
    const todayRecord = await this.prisma.attendance.findUnique({
      where: {
        employeeId_date: {
          employeeId: user.userId,
          date: todayDate,
        },
      },
    });

    // The phone ends tracking by this; its own clock can be wrong.
    const minutesSince = (checkInAt: Date) =>
      Math.floor((now.getTime() - checkInAt.getTime()) / 60000);

    const isPlaceholder = todayRecord?.deviceId === LEAVE_DEVICE_ID;
    if (todayRecord && !todayRecord.deletedAt && !isPlaceholder) {
      if (todayRecord.checkOutAt) {
        return {
          state: 'CHECKED_OUT',
          attendanceId: todayRecord.id,
          checkInAt: todayRecord.checkInAt,
          checkOutAt: todayRecord.checkOutAt,
          workDurationMin: todayRecord.workDurationMin,
        };
      }
      return {
        state: 'CHECKED_IN',
        attendanceId: todayRecord.id,
        checkInAt: todayRecord.checkInAt,
        checkOutAt: null,
        workDurationMin: null,
        openForMin: minutesSince(todayRecord.checkInAt),
      };
    }

    // Check for an open record from a previous business date (e.g. night shift or missed checkout)
    const openPrevious = await this.prisma.attendance.findFirst({
      where: {
        employeeId: user.userId,
        deletedAt: null,
        checkOutAt: null,
        deviceId: { not: LEAVE_DEVICE_ID },
        date: { lt: todayDate },
      },
      orderBy: { checkInAt: 'desc' },
    });

    if (
      openPrevious &&
      now.getTime() - openPrevious.checkInAt.getTime() <= MAX_SHIFT_MS
    ) {
      return {
        state: 'CHECKED_IN',
        attendanceId: openPrevious.id,
        checkInAt: openPrevious.checkInAt,
        checkOutAt: null,
        workDurationMin: null,
        openForMin: minutesSince(openPrevious.checkInAt),
      };
    }

    const halfDayLeave = await this.halfDayLeaveOn(this.prisma, user.userId, todayDate);
    const isOnLeave =
      halfDayLeave.length > 1 ||
      (isPlaceholder &&
        !todayRecord?.deletedAt &&
        todayRecord?.status === AttendanceStatus.LEAVE);

    return {
      state: isOnLeave ? 'ON_LEAVE' : 'NOT_CHECKED_IN',
      attendanceId: null,
      checkInAt: null,
      checkOutAt: null,
      workDurationMin: null,
      // HR adds the forgotten check-out; it does not stop today's check-in.
      missedCheckOutDate: openPrevious?.date.toISOString().slice(0, 10) ?? null,
      halfDayLeave: isOnLeave ? null : (halfDayLeave[0] ?? null),
    };
  }

  /** The halves of this day that are approved leave; a full day is stored as attendance. */
  private async halfDayLeaveOn(
    db: Prisma.TransactionClient,
    employeeId: string,
    date: Date,
  ): Promise<Array<HalfDaySession | null>> {
    const leaves = await db.leave.findMany({
      where: {
        employeeId,
        deletedAt: null,
        status: LeaveStatus.APPROVED,
        isHalfDay: true,
        startDate: date,
      },
      select: { halfDaySession: true },
      orderBy: { halfDaySession: 'asc' },
    });
    return leaves.map((leave) => leave.halfDaySession);
  }

  async manualUpdate(
    reviewer: AuthUser,
    attendanceId: string,
    body: ManualAttendanceUpdateDto,
    ipAddress?: string,
  ) {
    const existing = await this.prisma.attendance.findUnique({
      where: { id: attendanceId },
    });
    if (!existing || existing.deletedAt) {
      throw new NotFoundException('Attendance record not found');
    }
    if (reviewer.role === Role.HR && existing.employeeId === reviewer.userId) {
      throw new BadRequestException(
        'Your own attendance must be corrected by another HR user or an admin',
      );
    }
    if (existing.deviceId === LEAVE_DEVICE_ID && body.status) {
      throw new BadRequestException('This day is leave. Cancel or shorten the leave instead');
    }
    if (body.checkOutAt) {
      this.assertCheckOutFits(existing, new Date(body.checkOutAt));
    }

    const newCheckOutAt = body.checkOutAt
      ? new Date(body.checkOutAt)
      : existing.checkOutAt;
    const workDurationMin =
      newCheckOutAt && existing.checkInAt
        ? Math.max(
            0,
            Math.floor(
              (newCheckOutAt.getTime() - existing.checkInAt.getTime()) / 60000,
            ),
          )
        : existing.workDurationMin;

    // The same rule as for a check-out in the app, but approved leave stays leave.
    const newStatus =
      body.checkOutAt &&
      workDurationMin !== null &&
      existing.status !== AttendanceStatus.LEAVE
        ? workedStatus(workDurationMin)
        : existing.status;

    const status = body.status ?? newStatus;
    const isOver = newCheckOutAt !== null || !OPEN_STATUSES.includes(status);

    return this.prisma.$transaction(async (tx) => {
      await waitForPayrollMonth(tx, existing.date);
      const updated = await tx.attendance.update({
        where: { id: attendanceId },
        data: {
          checkOutAt: newCheckOutAt,
          status,
          workDurationMin,
          locationAlertAt: isOver ? null : undefined,
        },
      });

      await tx.auditLog.create({
        data: {
          id: ulid(),
          userId: reviewer.userId,
          role: reviewer.role,
          action: 'ATTENDANCE_MANUAL_UPDATE',
          module: 'ATTENDANCE',
          targetId: attendanceId,
          meta: {
            reason: body.reason,
            previousCheckOutAt: existing.checkOutAt,
            previousStatus: existing.status,
            newCheckOutAt,
            newStatus: updated.status,
          },
          ipAddress,
        },
      });

      // A finalized payroll never changes, so HR has to know that it needs a correction.
      const months = await finalizedPayrollMonths(tx, existing.date, existing.date);
      return { ...updated, finalizedPayrollMonths: months };
    });
  }

  private assertCheckOutFits(
    attendance: { checkInAt: Date; deviceId: string },
    checkOutAt: Date,
  ) {
    if (attendance.deviceId === LEAVE_DEVICE_ID) {
      throw new BadRequestException('There is no check-in on this day');
    }
    const sinceCheckIn = checkOutAt.getTime() - attendance.checkInAt.getTime();
    if (Number.isNaN(sinceCheckIn)) {
      throw new BadRequestException('The check-out time is not valid');
    }
    if (sinceCheckIn <= 0) {
      throw new BadRequestException('Check-out must be after the check-in');
    }
    if (checkOutAt.getTime() > Date.now()) {
      throw new BadRequestException('Check-out cannot be in the future');
    }
    if (sinceCheckIn > 24 * HOUR_MS) {
      throw new BadRequestException('Check-out must be within 24 hours of the check-in');
    }
  }
}
