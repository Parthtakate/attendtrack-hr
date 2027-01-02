import {
  Injectable,
  ForbiddenException,
  NotFoundException,
  BadGatewayException,
  BadRequestException,
} from '@nestjs/common';
import { FieldVisitStatus, Prisma, Role } from '@prisma/client';
import { ulid } from 'ulid';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { parseDateOnly } from '../../common/date-only';
import {
  AssignFieldVisitDto,
  CreateFieldVisitDto,
  FieldVisitQueryDto,
  ReviewFieldVisitExceptionDto,
  UpdateFieldVisitStatusDto,
} from './dto/field-visits.dto';

@Injectable()
export class FieldVisitsService {
  private readonly geocodeCache = new Map<
    string,
    { results: Array<{ displayName: string; lat: number; lng: number }>; expiresAt: number }
  >();

  constructor(private readonly prisma: PrismaService) {}

  private haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
    const toRad = (deg: number) => (deg * Math.PI) / 180;
    const R = 6371000;
    const dLat = toRad(lat2 - lat1);
    const dLng = toRad(lng2 - lng1);
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  async geocodeAddress(query: string) {
    const q = (query ?? '').trim();
    if (q.length < 3) {
      throw new BadRequestException('Address query must be at least 3 characters');
    }

    const cacheKey = q.toLowerCase();
    const cached = this.geocodeCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return { results: cached.results, cached: true };
    }

    const baseUrl =
      process.env.GEOCODING_URL ?? 'https://nominatim.openstreetmap.org/search';
    const url = `${baseUrl}?format=json&limit=5&q=${encodeURIComponent(q)}`;

    let res: Response;
    try {
      res = await fetch(url, {
        headers: { 'User-Agent': 'AttendTrackHR/1.0' },
      });
    } catch {
      throw new BadGatewayException('Geocoding service unreachable');
    }

    if (!res.ok) {
      throw new BadGatewayException(`Geocoding failed with status ${res.status}`);
    }

    const raw = (await res.json()) as Array<{
      display_name?: string;
      lat?: string;
      lon?: string;
    }>;

    const results = (Array.isArray(raw) ? raw : [])
      .map((item) => ({
        displayName: item.display_name ?? q,
        lat: Number(item.lat),
        lng: Number(item.lon),
      }))
      .filter((r) => Number.isFinite(r.lat) && Number.isFinite(r.lng));

    this.geocodeCache.set(cacheKey, {
      results,
      expiresAt: Date.now() + 1000 * 60 * 60, // 1 hour
    });

    return { results, cached: false };
  }

  async reverseGeocode(lat: number, lng: number): Promise<{ address: string | null }> {
    if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
      throw new BadRequestException('Invalid latitude');
    }
    if (!Number.isFinite(lng) || lng < -180 || lng > 180) {
      throw new BadRequestException('Invalid longitude');
    }

    const baseUrl =
      process.env.REVERSE_GEOCODING_URL ?? 'https://nominatim.openstreetmap.org/reverse';
    const url = `${baseUrl}?format=json&lat=${encodeURIComponent(String(lat))}&lon=${encodeURIComponent(String(lng))}`;

    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': 'AttendTrackHR/1.0' },
      });
      if (!res.ok) return { address: null };
      const raw = (await res.json()) as { display_name?: string };
      return { address: raw.display_name ?? null };
    } catch {
      return { address: null };
    }
  }

  async create(user: AuthUser, dto: CreateFieldVisitDto, ipAddress?: string) {
    if (this.prisma.user) {
      const emp = await this.prisma.user.findUnique({
        where: { id: dto.employeeId },
        select: { id: true, isActive: true, deletedAt: true },
      });
      if (!emp || emp.deletedAt || !emp.isActive) {
        throw new NotFoundException('Target employee not found or inactive');
      }
    }
    if (user.role === Role.SUPERVISOR && this.prisma.supervisorTeam) {
      const member = await this.prisma.supervisorTeam.findFirst({
        where: { supervisorId: user.userId, employeeId: dto.employeeId, removedAt: null },
      });
      if (!member) {
        throw new ForbiddenException('Employee is not in your assigned team');
      }
    }

    if (!Number.isFinite(dto.lat) || dto.lat < -90 || dto.lat > 90) {
      throw new BadRequestException('Latitude must be between -90 and 90');
    }
    if (!Number.isFinite(dto.lng) || dto.lng < -180 || dto.lng > 180) {
      throw new BadRequestException('Longitude must be between -180 and 180');
    }

    const visitDate = parseDateOnly(dto.visitDate, 'visitDate');

    return this.prisma.$transaction(async (tx) => {
      const created = await tx.fieldVisit.create({
        data: {
          id: ulid(),
          title: dto.title,
          purpose: dto.purpose,
          employeeId: dto.employeeId,
          assignedBy: user.userId,
          visitDate,
          scheduledTime: dto.scheduledTime,
          customerName: dto.customerName ?? null,
          address: dto.address ?? null,
          landmark: dto.landmark ?? null,
          instructions: dto.instructions ?? null,
          lat: new Prisma.Decimal(dto.lat),
          lng: new Prisma.Decimal(dto.lng),
          locationSource: dto.locationSource ?? null,
          destinationAccuracy: dto.destinationAccuracy ?? null,
          locationCapturedAt: dto.locationCapturedAt ? new Date(dto.locationCapturedAt) : null,
          locationConfirmedAt: dto.locationConfirmedAt ? new Date(dto.locationConfirmedAt) : new Date(),
          geofenceRadiusM: dto.geofenceRadiusM ?? 100,
          status: FieldVisitStatus.ASSIGNED,
        },
      });

      await tx.auditLog.create({
        data: {
          id: ulid(),
          userId: user.userId,
          role: user.role,
          action: 'FIELD_VISIT_CREATED',
          module: 'FIELD_VISITS',
          targetId: created.id,
          meta: { employeeId: dto.employeeId, visitDate: dto.visitDate },
          ipAddress,
        },
      });

      return created;
    });
  }

  async findAll(user: AuthUser, query: FieldVisitQueryDto) {
    const where: Prisma.FieldVisitWhereInput = { deletedAt: null };

    if (user.role === Role.EMPLOYEE) {
      if (query.employeeId && query.employeeId !== user.userId) {
        throw new ForbiddenException('Employees can only view their own visits');
      }
      where.employeeId = user.userId;
    } else if (user.role === Role.SUPERVISOR) {
      const team = await this.prisma.supervisorTeam.findMany({
        where: { supervisorId: user.userId, removedAt: null },
        select: { employeeId: true },
      });
      // Their own visits too.
      const visibleIds = [user.userId, ...team.map((t) => t.employeeId)];
      if (query.employeeId) {
        if (!visibleIds.includes(query.employeeId)) {
          throw new ForbiddenException('Employee is not in your assigned team');
        }
        where.employeeId = query.employeeId;
      } else {
        where.employeeId = { in: visibleIds };
      }
    } else if (query.employeeId) {
      where.employeeId = query.employeeId;
    }

    if (query.status) {
      where.status = query.status;
    }

    const skip = (query.page - 1) * query.limit;
    const [items, total] = await Promise.all([
      this.prisma.fieldVisit.findMany({
        where,
        // The id keeps visits of the same day in one order, so no page skips one.
        orderBy: [{ visitDate: 'desc' }, { id: 'desc' }],
        skip,
        take: query.limit,
        include: {
          employee: { select: { id: true, name: true, employeeCode: true } },
        },
      }),
      this.prisma.fieldVisit.count({ where }),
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

  async findOne(user: AuthUser, id: string) {
    const visit = await this.prisma.fieldVisit.findUnique({
      where: { id },
      include: {
        employee: { select: { id: true, name: true, employeeCode: true } },
      },
    });
    if (!visit || visit.deletedAt) {
      throw new NotFoundException('Field visit not found');
    }

    if (user.role === Role.EMPLOYEE && visit.employeeId !== user.userId) {
      throw new ForbiddenException('Access denied');
    }

    if (user.role === Role.SUPERVISOR && visit.employeeId !== user.userId) {
      const assignment = await this.prisma.supervisorTeam.findFirst({
        where: {
          supervisorId: user.userId,
          employeeId: visit.employeeId,
          removedAt: null,
        },
      });
      if (!assignment) {
        throw new ForbiddenException('Employee is not in your assigned team');
      }
    }

    return visit;
  }

  async assign(
    user: AuthUser,
    id: string,
    dto: AssignFieldVisitDto,
    ipAddress?: string,
  ) {
    const visit = await this.prisma.fieldVisit.findUnique({ where: { id } });
    if (!visit || visit.deletedAt) {
      throw new NotFoundException('Field visit not found');
    }
    if (visit.status === FieldVisitStatus.COMPLETED) {
      throw new BadRequestException('A completed visit cannot be given to someone else');
    }
    const target = await this.prisma.user.findUnique({
      where: { id: dto.employeeId },
      select: { isActive: true, deletedAt: true },
    });
    if (!target || target.deletedAt || !target.isActive) {
      throw new NotFoundException('Target employee not found or inactive');
    }

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.fieldVisit.update({
        where: { id },
        data: {
          employeeId: dto.employeeId,
          assignedBy: user.userId,
          status: FieldVisitStatus.ASSIGNED,
        },
      });

      await tx.auditLog.create({
        data: {
          id: ulid(),
          userId: user.userId,
          role: user.role,
          action: 'FIELD_VISIT_ASSIGNED',
          module: 'FIELD_VISITS',
          targetId: id,
          meta: { employeeId: dto.employeeId },
          ipAddress,
        },
      });

      return updated;
    });
  }

  async updateStatus(
    user: AuthUser,
    id: string,
    dto: UpdateFieldVisitStatusDto,
    ipAddress?: string,
  ) {
    const visit = await this.prisma.fieldVisit.findUnique({ where: { id } });
    if (!visit || visit.deletedAt) {
      throw new NotFoundException('Field visit not found');
    }

    if (
      (user.role === Role.EMPLOYEE || user.role === Role.SUPERVISOR) &&
      visit.employeeId !== user.userId
    ) {
      throw new ForbiddenException('Only the assigned person can update this visit');
    }

    if (dto.idempotencyKey && visit.lastIdempotencyKey === dto.idempotencyKey) {
      return visit;
    }

    if (
      visit.status === FieldVisitStatus.COMPLETED ||
      visit.status === FieldVisitStatus.CANCELLED
    ) {
      throw new BadRequestException(
        `Cannot transition field visit from ${visit.status} to ${dto.status}`,
      );
    }

    let checkInDistanceM: number | undefined;
    let verificationStatus: string | undefined;

    if (dto.gpsUnavailable) {
      verificationStatus = dto.gpsFailureReason ? 'PENDING_REVIEW' : 'GPS_UNAVAILABLE';
    } else if (dto.lat !== undefined && dto.lng !== undefined) {
      if (!Number.isFinite(dto.lat) || dto.lat < -90 || dto.lat > 90) {
        throw new BadRequestException('Latitude must be between -90 and 90');
      }
      if (!Number.isFinite(dto.lng) || dto.lng < -180 || dto.lng > 180) {
        throw new BadRequestException('Longitude must be between -180 and 180');
      }

      const radiusM = visit.geofenceRadiusM ?? Number(process.env.VISIT_GEOFENCE_RADIUS_M ?? 100);
      const acceptableAcc = Number(process.env.GPS_ACCEPTABLE_ACCURACY_M ?? 75);

      if (visit.lat !== null && visit.lng !== null) {
        checkInDistanceM = this.haversineMeters(
          dto.lat,
          dto.lng,
          Number(visit.lat),
          Number(visit.lng),
        );
        if (dto.accuracy !== undefined && dto.accuracy > acceptableAcc) {
          verificationStatus = 'LOW_CONFIDENCE';
        } else if (checkInDistanceM > radiusM) {
          verificationStatus = 'OUTSIDE_GEOFENCE';
        } else {
          verificationStatus = 'VERIFIED';
        }
      } else {
        verificationStatus = 'NO_DESTINATION';
      }
    }

    const checkInAt = dto.capturedAt ? new Date(dto.capturedAt) : new Date();

    const isCheckInUpdate =
      dto.status === FieldVisitStatus.IN_PROGRESS || visit.checkInAt === null;

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.fieldVisit.update({
        where: { id },
        data: {
          status: dto.status,
          remarks: dto.remarks,
          completionDetails: dto.completionDetails,
          ...(dto.idempotencyKey ? { lastIdempotencyKey: dto.idempotencyKey } : {}),
          ...(isCheckInUpdate && dto.gpsUnavailable
            ? {
                verificationStatus,
                gpsFailureReason: dto.gpsFailureReason ?? null,
              }
            : isCheckInUpdate && dto.lat !== undefined && dto.lng !== undefined
              ? {
                  checkInLat: new Prisma.Decimal(dto.lat),
                  checkInLng: new Prisma.Decimal(dto.lng),
                  checkInAccuracy: dto.accuracy,
                  checkInAt,
                  checkInDistanceM,
                  verificationStatus,
                }
              : {}),
        },
      });

      await tx.auditLog.create({
        data: {
          id: ulid(),
          userId: user.userId,
          role: user.role,
          action: 'FIELD_VISIT_STATUS_UPDATED',
          module: 'FIELD_VISITS',
          targetId: id,
          meta: { status: dto.status, verificationStatus },
          ipAddress,
        },
      });

      return updated;
    });
  }

  async reviewException(
    user: AuthUser,
    id: string,
    dto: ReviewFieldVisitExceptionDto,
    ipAddress?: string,
  ) {
    if (user.role !== Role.ADMIN && user.role !== Role.HR) {
      throw new ForbiddenException('Only HR or Admin can review GPS exceptions');
    }

    const visit = await this.prisma.fieldVisit.findUnique({ where: { id } });
    if (!visit || visit.deletedAt) {
      throw new NotFoundException('Field visit not found');
    }

    const verificationStatus = dto.decision === 'APPROVED' ? 'VERIFIED' : 'REJECTED';

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.fieldVisit.update({
        where: { id },
        data: {
          verificationStatus,
          exceptionReviewedBy: user.userId,
          exceptionReviewedAt: new Date(),
          exceptionReviewNote: dto.note ?? null,
        },
      });

      await tx.auditLog.create({
        data: {
          id: ulid(),
          userId: user.userId,
          role: user.role,
          action: 'FIELD_VISIT_EXCEPTION_REVIEWED',
          module: 'FIELD_VISITS',
          targetId: id,
          meta: { decision: dto.decision, note: dto.note ?? null },
          ipAddress,
        },
      });

      return updated;
    });
  }
}
