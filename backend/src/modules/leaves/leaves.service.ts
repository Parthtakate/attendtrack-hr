import {
  Injectable,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import {
  AttendanceStatus,
  LeaveStatus,
  LeaveType,
  Prisma,
  Role,
} from '@prisma/client';
import { ulid } from 'ulid';
import { PrismaService } from '../../prisma/prisma.service';
import { FcmService } from '../../common/notifications/fcm.service';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { CreateLeaveDto, LeaveQueryDto, ReviewLeaveDto } from './dto/leaves.dto';

function enumerateDates(start: Date, end: Date): Date[] {
  const dates: Date[] = [];
  const cursor = new Date(start.getTime());
  while (cursor <= end) {
    dates.push(new Date(cursor.getTime()));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return dates;
}

@Injectable()
export class LeavesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly fcmService: FcmService,
  ) {}

  async apply(
    user: AuthUser,
    dto: CreateLeaveDto,
    idempotencyKey?: string,
    ipAddress?: string,
  ) {
    if (idempotencyKey) {
      const existing = await this.prisma.idempotencyKey.findUnique({
        where: { key: idempotencyKey },
      });
      if (existing) {
        return existing.response;
      }
    }

    const startDate = new Date(`${dto.startDate}T00:00:00.000Z`);
    const endDate = new Date(`${dto.endDate}T00:00:00.000Z`);

    if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime())) {
      throw new BadRequestException('Invalid startDate or endDate');
    }

    if (startDate > endDate) {
      throw new BadRequestException('startDate must be before or equal to endDate');
    }

    if (dto.isHalfDay && dto.startDate !== dto.endDate) {
      throw new BadRequestException('Half-day leave must be for a single date');
    }

    const overlapping = await this.prisma.leave.findFirst({
      where: {
        employeeId: user.userId,
        deletedAt: null,
        status: { in: [LeaveStatus.PENDING, LeaveStatus.APPROVED] },
        startDate: { lte: endDate },
        endDate: { gte: startDate },
      },
    });

    if (overlapping) {
      throw new ConflictException({
        code: 'OVERLAPPING_LEAVE',
        message: 'Leave request overlaps with an existing pending or approved leave',
      });
    }

    const leave = await this.prisma.$transaction(async (tx) => {
      const created = await tx.leave.create({
        data: {
          id: ulid(),
          employeeId: user.userId,
          type: dto.type,
          startDate,
          endDate,
          isHalfDay: dto.isHalfDay,
          reason: dto.reason,
          status: LeaveStatus.PENDING,
        },
      });

      await tx.auditLog.create({
        data: {
          id: ulid(),
          userId: user.userId,
          role: user.role,
          action: 'LEAVE_SUBMITTED',
          module: 'LEAVES',
          targetId: created.id,
          meta: {
            type: dto.type,
            startDate: dto.startDate,
            endDate: dto.endDate,
            isHalfDay: dto.isHalfDay,
          },
          ipAddress,
        },
      });

      if (idempotencyKey) {
        await tx.idempotencyKey.create({
          data: {
            key: idempotencyKey,
            endpoint: 'POST /api/v1/leaves',
            statusCode: 201,
            response: created,
          },
        });
      }

      return created;
    });

    // Notify all active HR users
    const hrUsers = await this.prisma.user.findMany({
      where: { role: Role.HR, isActive: true, deletedAt: null, fcmToken: { not: null } },
      select: { fcmToken: true },
    });
    const tokens = hrUsers.map((u) => u.fcmToken).filter((t): t is string => Boolean(t));
    await this.fcmService.sendToTokens(
      tokens,
      'New Leave Request',
      `Leave request submitted (${dto.type}) for ${dto.startDate} to ${dto.endDate}`,
      { leaveId: leave.id },
    );

    return leave;
  }

  async findAll(user: AuthUser, query: LeaveQueryDto) {
    const where: Prisma.LeaveWhereInput = { deletedAt: null };

    if (user.role === Role.EMPLOYEE) {
      if (query.employeeId && query.employeeId !== user.userId) {
        throw new ForbiddenException('Employees can only view their own leaves');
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
    } else if (query.employeeId) {
      where.employeeId = query.employeeId;
    }

    if (query.status) {
      where.status = query.status;
    }

    if (query.month && query.year) {
      const start = new Date(Date.UTC(query.year, query.month - 1, 1));
      const end = new Date(Date.UTC(query.year, query.month, 1));
      where.startDate = { lt: end };
      where.endDate = { gte: start };
    }

    const skip = (query.page - 1) * query.limit;
    const [items, total] = await Promise.all([
      this.prisma.leave.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: query.limit,
      }),
      this.prisma.leave.count({ where }),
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

  async getBalances(user: AuthUser, employeeId: string, year: number) {
    if (user.role === Role.EMPLOYEE && employeeId !== user.userId) {
      throw new ForbiddenException('Employees can only view their own leave balances');
    }

    if (user.role === Role.SUPERVISOR) {
      const assignment = await this.prisma.supervisorTeam.findFirst({
        where: { supervisorId: user.userId, employeeId, removedAt: null },
      });
      if (!assignment) {
        throw new ForbiddenException('Employee is not in your assigned team');
      }
    }

    return this.prisma.leaveBalance.findMany({
      where: { employeeId, year },
      orderBy: { leaveType: 'asc' },
    });
  }

  async approve(
    user: AuthUser,
    leaveId: string,
    dto: ReviewLeaveDto,
    ipAddress?: string,
  ) {
    const leave = await this.prisma.leave.findUnique({ where: { id: leaveId } });
    if (!leave || leave.deletedAt) {
      throw new NotFoundException('Leave request not found');
    }

    if (leave.status !== LeaveStatus.PENDING) {
      throw new ConflictException(`Cannot approve leave with status ${leave.status}`);
    }

    const dates = enumerateDates(leave.startDate, leave.endDate);
    const daysCount = leave.isHalfDay ? 1 : dates.length;
    const year = leave.startDate.getUTCFullYear();

    const updated = await this.prisma.$transaction(async (tx) => {
      const approved = await tx.leave.update({
        where: { id: leaveId },
        data: {
          status: LeaveStatus.APPROVED,
          reviewedBy: user.userId,
          reviewNote: dto.reviewNote,
          reviewedAt: new Date(),
        },
      });

      if (leave.type !== LeaveType.UNPAID) {
        await tx.leaveBalance.upsert({
          where: {
            employeeId_year_leaveType: {
              employeeId: leave.employeeId,
              year,
              leaveType: leave.type,
            },
          },
          update: { used: { increment: daysCount } },
          create: {
            id: ulid(),
            employeeId: leave.employeeId,
            year,
            leaveType: leave.type,
            totalAllowed: 0,
            used: daysCount,
          },
        });
      }

      for (const d of dates) {
        await tx.attendance.upsert({
          where: {
            employeeId_date: {
              employeeId: leave.employeeId,
              date: d,
            },
          },
          update: { status: AttendanceStatus.LEAVE },
          create: {
            id: ulid(),
            employeeId: leave.employeeId,
            date: d,
            checkInAt: d,
            checkInLat: new Prisma.Decimal(0),
            checkInLng: new Prisma.Decimal(0),
            checkInSelfie: 'LEAVE',
            deviceId: 'SYSTEM',
            status: AttendanceStatus.LEAVE,
          },
        });
      }

      await tx.auditLog.create({
        data: {
          id: ulid(),
          userId: user.userId,
          role: user.role,
          action: 'LEAVE_APPROVED',
          module: 'LEAVES',
          targetId: leaveId,
          meta: { daysCount, type: leave.type, reviewNote: dto.reviewNote },
          ipAddress,
        },
      });

      return approved;
    });

    const emp = await this.prisma.user.findUnique({
      where: { id: leave.employeeId },
      select: { fcmToken: true },
    });
    if (emp?.fcmToken) {
      await this.fcmService.sendToTokens(
        [emp.fcmToken],
        'Leave Approved',
        `Your ${leave.type} leave request has been approved.`,
        { leaveId },
      );
    }

    return updated;
  }

  async reject(
    user: AuthUser,
    leaveId: string,
    dto: ReviewLeaveDto,
    ipAddress?: string,
  ) {
    const leave = await this.prisma.leave.findUnique({ where: { id: leaveId } });
    if (!leave || leave.deletedAt) {
      throw new NotFoundException('Leave request not found');
    }

    const wasApproved = leave.status === LeaveStatus.APPROVED;
    const dates = enumerateDates(leave.startDate, leave.endDate);
    const daysCount = leave.isHalfDay ? 1 : dates.length;
    const year = leave.startDate.getUTCFullYear();

    const updated = await this.prisma.$transaction(async (tx) => {
      const rejected = await tx.leave.update({
        where: { id: leaveId },
        data: {
          status: LeaveStatus.REJECTED,
          reviewedBy: user.userId,
          reviewNote: dto.reviewNote,
          reviewedAt: new Date(),
        },
      });

      if (wasApproved) {
        if (leave.type !== LeaveType.UNPAID) {
          await tx.leaveBalance.updateMany({
            where: {
              employeeId: leave.employeeId,
              year,
              leaveType: leave.type,
              used: { gte: daysCount },
            },
            data: { used: { decrement: daysCount } },
          });
        }

        await tx.attendance.updateMany({
          where: {
            employeeId: leave.employeeId,
            date: { in: dates },
            status: AttendanceStatus.LEAVE,
          },
          data: { status: AttendanceStatus.ABSENT },
        });
      }

      await tx.auditLog.create({
        data: {
          id: ulid(),
          userId: user.userId,
          role: user.role,
          action: 'LEAVE_REJECTED',
          module: 'LEAVES',
          targetId: leaveId,
          meta: { wasApproved, reviewNote: dto.reviewNote },
          ipAddress,
        },
      });

      return rejected;
    });

    const emp = await this.prisma.user.findUnique({
      where: { id: leave.employeeId },
      select: { fcmToken: true },
    });
    if (emp?.fcmToken) {
      await this.fcmService.sendToTokens(
        [emp.fcmToken],
        'Leave Rejected',
        `Your ${leave.type} leave request has been rejected.`,
        { leaveId },
      );
    }

    return updated;
  }
}
