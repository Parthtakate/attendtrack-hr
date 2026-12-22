import {
  Injectable,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  Logger,
} from '@nestjs/common';
import { AttendanceStatus, Prisma, Role } from '@prisma/client';
import { ulid } from 'ulid';
import { PrismaService } from '../../prisma/prisma.service';
import { R2Service } from '../../common/storage/r2.service';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { CheckInDto, CheckOutDto, AttendanceQueryDto } from './dto/attendance.dto';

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

    if (idempotencyKey) {
      const existing = await this.prisma.idempotencyKey.findUnique({
        where: { key: idempotencyKey },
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

    if (duplicate && !duplicate.deletedAt) {
      throw new ConflictException({
        code: 'ATTENDANCE_DUPLICATE',
        message: 'Attendance already recorded for today',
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
    const { isLate, lateMinutes } = activeShift
      ? evaluateLateArrival(now, activeShift.startTime, activeShift.graceMinutes)
      : { isLate: false, lateMinutes: 0 };

    const fraudFlags: Prisma.InputJsonObject = activeShift
      ? {}
      : { missingShift: true };

    let officeLocationId: string | undefined;
    let checkInDistanceM: number | undefined;
    let geofenceStatus: string | undefined;

    const activeOffices = this.prisma.officeLocation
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
          `Outside office geofence (${Math.round(minDist)}m from ${nearest.name}, allowed ${nearest.radiusMeters}m). Please move closer or request HR exception.`,
        );
      }
      geofenceStatus = 'INSIDE_GEOFENCE';
    }

    const selfieKey = `selfies/${user.userId}/${dateStr}-checkin.webp`;
    await this.r2Service.uploadWebp(selfieKey, file.buffer);

    try {
      const attendance = await this.prisma.$transaction(async (tx) => {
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
          deletedAt: null,
        };
        const created = duplicate
          ? await tx.attendance.update({
              where: { id: duplicate.id },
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

        if (idempotencyKey) {
          await tx.idempotencyKey.create({
            data: {
              key: idempotencyKey,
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
      // Clean up uploaded selfie if DB transaction fails
      await this.r2Service.deleteObject(selfieKey);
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

    if (idempotencyKey) {
      const existing = await this.prisma.idempotencyKey.findUnique({
        where: { key: idempotencyKey },
      });
      if (existing) {
        return existing.response;
      }
    }

    const attendance = await this.prisma.attendance.findUnique({
      where: { id: attendanceId },
    });

    if (!attendance || attendance.deletedAt || attendance.employeeId !== user.userId) {
      throw new NotFoundException('Open attendance record not found');
    }

    if (attendance.checkOutAt) {
      throw new ConflictException({
        code: 'ALREADY_CHECKED_OUT',
        message: 'Attendance already checked out',
      });
    }

    const now = new Date();
    const dateStr = getIstDateString(attendance.date);
    const selfieKey = `selfies/${user.userId}/${dateStr}-checkout.webp`;

    await this.r2Service.uploadWebp(selfieKey, file.buffer);

    const workDurationMin = Math.max(
      0,
      Math.floor((now.getTime() - attendance.checkInAt.getTime()) / 60000),
    );
    const status =
      workDurationMin >= 300 ? AttendanceStatus.PRESENT : AttendanceStatus.HALF_DAY;

    try {
      const updated = await this.prisma.$transaction(async (tx) => {
        const record = await tx.attendance.update({
          where: { id: attendanceId },
          data: {
            checkOutAt: now,
            checkOutLat: new Prisma.Decimal(dto.lat),
            checkOutLng: new Prisma.Decimal(dto.lng),
            checkOutSelfie: selfieKey,
            workDurationMin,
            status,
          },
        });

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

        if (idempotencyKey) {
          await tx.idempotencyKey.create({
            data: {
              key: idempotencyKey,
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
      await this.r2Service.deleteObject(selfieKey);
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
      where.date = new Date(`${query.date}T00:00:00.000Z`);
    } else if (query.month && query.year) {
      const start = new Date(Date.UTC(query.year, query.month - 1, 1));
      const end = new Date(Date.UTC(query.year, query.month, 1));
      where.date = { gte: start, lt: end };
    }

    const skip = (query.page - 1) * query.limit;

    const [items, total] = await Promise.all([
      this.prisma.attendance.findMany({
        where,
        orderBy: { date: 'desc' },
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
        },
      }),
      this.prisma.attendance.count({ where }),
    ]);

    return {
      items,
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

    if (todayRecord && !todayRecord.deletedAt) {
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
      };
    }

    // Check for an open record from a previous business date (e.g. night shift or missed checkout)
    const openPrevious = await this.prisma.attendance.findFirst({
      where: {
        employeeId: user.userId,
        deletedAt: null,
        checkOutAt: null,
        date: { lt: todayDate },
      },
      orderBy: { checkInAt: 'desc' },
    });

    if (openPrevious) {
      const hoursSinceCheckIn =
        (now.getTime() - openPrevious.checkInAt.getTime()) / 3600000;
      if (hoursSinceCheckIn <= 16) {
        return {
          state: 'CHECKED_IN',
          attendanceId: openPrevious.id,
          checkInAt: openPrevious.checkInAt,
          checkOutAt: null,
          workDurationMin: null,
        };
      }
      return {
        state: 'INCOMPLETE',
        attendanceId: openPrevious.id,
        checkInAt: openPrevious.checkInAt,
        checkOutAt: null,
        workDurationMin: null,
      };
    }

    return {
      state: 'NOT_CHECKED_IN',
      attendanceId: null,
      checkInAt: null,
      checkOutAt: null,
      workDurationMin: null,
    };
  }

  async manualUpdate(
    reviewer: AuthUser,
    attendanceId: string,
    body: { checkOutAt?: string; status?: AttendanceStatus; reason: string },
    ipAddress?: string,
  ) {
    const existing = await this.prisma.attendance.findUnique({
      where: { id: attendanceId },
    });
    if (!existing || existing.deletedAt) {
      throw new NotFoundException('Attendance record not found');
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

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.attendance.update({
        where: { id: attendanceId },
        data: {
          checkOutAt: newCheckOutAt,
          status: body.status ?? existing.status,
          workDurationMin,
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

      return updated;
    });
  }
}
