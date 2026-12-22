import {
  Injectable,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { ulid } from 'ulid';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { AssignShiftDto, CreateShiftDto } from './dto/shifts.dto';

@Injectable()
export class ShiftsService {
  constructor(private readonly prisma: PrismaService) {}

  async create(user: AuthUser, dto: CreateShiftDto, ipAddress?: string) {
    const existing = await this.prisma.shift.findUnique({
      where: { code: dto.code },
    });
    if (existing) {
      throw new ConflictException('Shift code already exists');
    }

    return this.prisma.$transaction(async (tx) => {
      const created = await tx.shift.create({
        data: {
          id: ulid(),
          code: dto.code,
          name: dto.name,
          startTime: dto.startTime,
          endTime: dto.endTime,
          breakMinutes: dto.breakMinutes,
          graceMinutes: dto.graceMinutes,
          halfDayThresholdMin: dto.halfDayThresholdMin,
          overtimeEligible: dto.overtimeEligible,
          isNightShift: dto.isNightShift,
          workingDays: dto.workingDays ?? ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'],
          weeklyOffs: dto.weeklyOffs ?? ['SUN'],
        },
      });

      await tx.auditLog.create({
        data: {
          id: ulid(),
          userId: user.userId,
          role: user.role,
          action: 'SHIFT_CREATED',
          module: 'SHIFTS',
          targetId: created.id,
          meta: { code: dto.code, name: dto.name },
          ipAddress,
        },
      });

      return created;
    });
  }

  async update(
    user: AuthUser,
    id: string,
    body: {
      name?: string;
      startTime?: string;
      endTime?: string;
      graceMinutes?: number;
      isNightShift?: boolean;
      isActive?: boolean;
    },
    ipAddress?: string,
  ) {
    const existing = await this.prisma.shift.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('Shift not found');
    }

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.shift.update({
        where: { id },
        data: {
          ...(body.name !== undefined ? { name: body.name } : {}),
          ...(body.startTime !== undefined ? { startTime: body.startTime } : {}),
          ...(body.endTime !== undefined ? { endTime: body.endTime } : {}),
          ...(body.graceMinutes !== undefined ? { graceMinutes: body.graceMinutes } : {}),
          ...(body.isNightShift !== undefined ? { isNightShift: body.isNightShift } : {}),
          ...(body.isActive !== undefined ? { isActive: body.isActive } : {}),
        },
      });

      await tx.auditLog.create({
        data: {
          id: ulid(),
          userId: user.userId,
          role: user.role,
          action: body.isActive === false ? 'SHIFT_DEACTIVATED' : 'SHIFT_UPDATED',
          module: 'SHIFTS',
          targetId: id,
          meta: body,
          ipAddress,
        },
      });

      return updated;
    });
  }

  async findAll() {
    return this.prisma.shift.findMany({
      where: { isActive: true },
      orderBy: { name: 'asc' },
      include: {
        assignments: {
          where: { effectiveTo: null },
          include: {
            employee: {
              select: { id: true, name: true, employeeCode: true },
            },
          },
        },
      },
    });
  }

  async assign(user: AuthUser, dto: AssignShiftDto, ipAddress?: string) {
    const shift = await this.prisma.shift.findUnique({
      where: { id: dto.shiftId },
    });
    if (!shift || !shift.isActive) {
      throw new NotFoundException('Active shift not found');
    }

    const effectiveFrom = new Date(`${dto.effectiveFrom}T00:00:00.000Z`);
    const effectiveTo = dto.effectiveTo
      ? new Date(`${dto.effectiveTo}T00:00:00.000Z`)
      : null;

    const overlapping = await this.prisma.shiftAssignment.findFirst({
      where: {
        employeeId: dto.employeeId,
        isActive: true,
        effectiveFrom: { lte: effectiveTo ?? new Date('9999-12-31T00:00:00.000Z') },
        OR: [
          { effectiveTo: null },
          { effectiveTo: { gte: effectiveFrom } },
        ],
      },
    });

    if (overlapping) {
      throw new ConflictException({
        code: 'SHIFT_ASSIGNMENT_OVERLAP',
        message: 'Employee already has an overlapping active shift assignment',
      });
    }

    return this.prisma.$transaction(async (tx) => {
      const assignment = await tx.shiftAssignment.create({
        data: {
          id: ulid(),
          employeeId: dto.employeeId,
          shiftId: dto.shiftId,
          effectiveFrom,
          effectiveTo,
          assignedBy: user.userId,
        },
      });

      await tx.auditLog.create({
        data: {
          id: ulid(),
          userId: user.userId,
          role: user.role,
          action: 'SHIFT_ASSIGNED',
          module: 'SHIFTS',
          targetId: assignment.id,
          meta: {
            employeeId: dto.employeeId,
            shiftId: dto.shiftId,
            effectiveFrom: dto.effectiveFrom,
          },
          ipAddress,
        },
      });

      return assignment;
    });
  }

  async getMyShifts(user: AuthUser) {
    return this.prisma.shiftAssignment.findMany({
      where: { employeeId: user.userId, isActive: true },
      include: { shift: true },
      orderBy: { effectiveFrom: 'desc' },
    });
  }
}
