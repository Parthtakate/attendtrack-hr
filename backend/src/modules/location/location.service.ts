import {
  Injectable,
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  ConflictException,
} from '@nestjs/common';
import { AttendanceStatus, Prisma, Role } from '@prisma/client';
import { ulid } from 'ulid';
import { PrismaService } from '../../prisma/prisma.service';
import { R2Service } from '../../common/storage/r2.service';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { MAX_SHIFT_MS, OPEN_STATUSES } from '../../common/shift';
import { parseDateOnly } from '../../common/date-only';
import { LocationPingDto, TimelineQueryDto } from './dto/location.dto';

export function haversineDistanceMetres(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const R = 6371000; // Earth radius in metres
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

@Injectable()
export class LocationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly r2Service: R2Service,
  ) {}

  async ping(user: AuthUser, dto: LocationPingDto, idempotencyKey?: string) {
    // The key is tied to the person, so nobody can read another person's stored answer.
    const storedKey = idempotencyKey ? `${user.userId}:${idempotencyKey}` : undefined;
    if (dto.accuracy > 100) {
      throw new BadRequestException('GPS accuracy must be 100 metres or better');
    }

    if (new Date(dto.clientAt).getTime() > Date.now() + 86_400_000) {
      throw new BadRequestException(
        'The phone clock is set to a future date. Fix the date and time on the phone',
      );
    }

    if (storedKey) {
      const existing = await this.prisma.idempotencyKey.findUnique({
        where: { key: storedKey },
      });
      if (existing) {
        return existing.response;
      }
    }

    const attendance = await this.prisma.attendance.findUnique({
      where: { id: dto.attendanceId },
    });

    if (!attendance || attendance.deletedAt) {
      throw new NotFoundException('Active attendance record not found');
    }

    if (attendance.employeeId !== user.userId) {
      throw new ForbiddenException('Cannot submit location ping for another employee');
    }

    if (attendance.checkOutAt) {
      throw new ConflictException({
        code: 'ALREADY_CHECKED_OUT',
        message: 'Cannot submit location pings after checkout',
      });
    }

    if (!OPEN_STATUSES.includes(attendance.status)) {
      throw new ConflictException({
        code: 'SHIFT_OVER',
        message: 'Location pings end when HR or leave closes the day',
      });
    }

    // A forgotten check-out: the person is no longer at work.
    if (Date.now() - attendance.checkInAt.getTime() > MAX_SHIFT_MS) {
      throw new ConflictException({
        code: 'SHIFT_OVER',
        message: 'Location pings end 16 hours after check-in',
      });
    }

    // Also for a location that is not stored below: the phone is still sending.
    await this.prisma.attendance.update({
      where: { id: attendance.id },
      data: { lastLocationAt: new Date(), locationAlertAt: null },
    });

    const lastPing = await this.prisma.locationPing.findFirst({
      where: {
        employeeId: user.userId,
        attendanceId: dto.attendanceId,
      },
      orderBy: { serverAt: 'desc' },
    });

    if (lastPing) {
      const dist = haversineDistanceMetres(
        Number(lastPing.lat),
        Number(lastPing.lng),
        dto.lat,
        dto.lng,
      );
      if (dist < 50) {
        const skippedResponse = {
          skipped: true,
          reason: 'DUPLICATE_DISTANCE',
          distanceMetres: Math.round(dist),
        };
        if (storedKey) {
          await this.remember(storedKey, skippedResponse);
        }
        return skippedResponse;
      }
    }

    const serverAt = new Date();
    const created = await this.prisma.locationPing.create({
      data: {
        id: ulid(),
        employeeId: user.userId,
        attendanceId: dto.attendanceId,
        lat: new Prisma.Decimal(dto.lat),
        lng: new Prisma.Decimal(dto.lng),
        accuracy: dto.accuracy,
        batteryLevel: dto.batteryLevel,
        clientAt: new Date(dto.clientAt),
        serverAt,
      },
    });

    const response = {
      id: created.id,
      skipped: false,
      serverAt: created.serverAt,
    };

    if (storedKey) {
      await this.remember(storedKey, response);
    }

    return response;
  }

  /** The same ping can arrive twice at the same moment; the answer is stored once. */
  private async remember(storedKey: string, response: Prisma.InputJsonValue): Promise<void> {
    try {
      await this.prisma.idempotencyKey.create({
        data: {
          key: storedKey,
          endpoint: 'POST /api/v1/location/ping',
          statusCode: 201,
          response,
        },
      });
    } catch (err) {
      if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')) {
        throw err;
      }
    }
  }

  async getTimeline(user: AuthUser, query: TimelineQueryDto) {
    if (user.role === Role.EMPLOYEE && query.employeeId !== user.userId) {
      throw new ForbiddenException('Employees can only view their own location timeline');
    }

    if (user.role === Role.SUPERVISOR && query.employeeId !== user.userId) {
      const assignment = await this.prisma.supervisorTeam.findFirst({
        where: {
          supervisorId: user.userId,
          employeeId: query.employeeId,
          removedAt: null,
        },
      });
      if (!assignment) {
        throw new ForbiddenException('Employee is not in your assigned team');
      }
    }

    const attendanceDate = parseDateOnly(query.date);
    const attendance = await this.prisma.attendance.findUnique({
      where: {
        employeeId_date: {
          employeeId: query.employeeId,
          date: attendanceDate,
        },
      },
      include: {
        locationPings: {
          orderBy: { serverAt: 'asc' },
        },
      },
    });

    const isSyntheticLeave =
      attendance?.status === AttendanceStatus.LEAVE ||
      (attendance?.deviceId === 'SYSTEM' && attendance?.checkInSelfie === 'LEAVE');

    if (!attendance || attendance.deletedAt || isSyntheticLeave) {
      return {
        employeeId: query.employeeId,
        date: query.date,
        points: [],
        totalDistanceMetres: 0,
        lastLocationAt: null,
        isCheckedIn: false,
        checkInSelfieUrl: null,
        checkOutSelfieUrl: null,
      };
    }

    const points: Array<{
      type: 'CHECK_IN' | 'PING' | 'CHECK_OUT';
      lat: number;
      lng: number;
      timestamp: Date;
      accuracy: number | null;
      batteryLevel?: number | null;
    }> = [
      {
        type: 'CHECK_IN',
        lat: Number(attendance.checkInLat),
        lng: Number(attendance.checkInLng),
        timestamp: attendance.checkInAt,
        accuracy: null,
      },
    ];

    for (const ping of attendance.locationPings) {
      points.push({
        type: 'PING',
        lat: Number(ping.lat),
        lng: Number(ping.lng),
        timestamp: ping.serverAt,
        accuracy: ping.accuracy,
        batteryLevel: ping.batteryLevel,
      });
    }

    if (
      attendance.checkOutAt &&
      attendance.checkOutLat !== null &&
      attendance.checkOutLng !== null
    ) {
      points.push({
        type: 'CHECK_OUT',
        lat: Number(attendance.checkOutLat),
        lng: Number(attendance.checkOutLng),
        timestamp: attendance.checkOutAt,
        accuracy: null,
      });
    }

    points.sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime());

    let totalDistanceMetres = 0;
    for (let i = 1; i < points.length; i++) {
      totalDistanceMetres += haversineDistanceMetres(
        points[i - 1].lat,
        points[i - 1].lng,
        points[i].lat,
        points[i].lng,
      );
    }

    const [checkInSelfieUrl, checkOutSelfieUrl] = await Promise.all([
      attendance.checkInSelfie
        ? this.r2Service.getSignedUrl(attendance.checkInSelfie, 3600)
        : Promise.resolve(null),
      attendance.checkOutSelfie
        ? this.r2Service.getSignedUrl(attendance.checkOutSelfie, 3600)
        : Promise.resolve(null),
    ]);

    return {
      employeeId: query.employeeId,
      date: query.date,
      points,
      totalDistanceMetres: Math.round(totalDistanceMetres),
      // Also set by a location that was too close to the last one to be stored.
      lastLocationAt: attendance.lastLocationAt,
      isCheckedIn: !attendance.checkOutAt && OPEN_STATUSES.includes(attendance.status),
      checkInSelfieUrl,
      checkOutSelfieUrl,
    };
  }
}
