import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  ConflictException,
  BadRequestException,
} from '@nestjs/common';
import { Prisma, Role } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { ulid } from 'ulid';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import {
  AssignRoleDto,
  AssignSupervisorDto,
  CreateEmployeeDto,
  CreateSalaryConfigDto,
  UpdateEmployeeDto,
} from './dto/employees.dto';

@Injectable()
export class EmployeesService {
  constructor(private readonly prisma: PrismaService) {}

  /** Parse a validated YYYY-MM-DD key as a UTC date-only value. */
  private toDateOnly(value: string | null): Date | null {
    if (value === null) return null;
    const date = new Date(`${value}T00:00:00.000Z`);
    if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
      throw new BadRequestException('Employment dates must be valid YYYY-MM-DD date-only values');
    }
    return date;
  }

  /** Reject an employment window whose start is after its end. */
  private assertEmploymentWindow(
    dateOfJoining: Date | null | undefined,
    exitDate: Date | null | undefined,
  ): void {
    if (dateOfJoining && exitDate && dateOfJoining > exitDate) {
      throw new BadRequestException('dateOfJoining must be on or before exitDate');
    }
  }

  async findAll(
    user: AuthUser,
    query: {
      search?: string;
      department?: string;
      isActive?: string;
      page?: number;
      limit?: number;
    },
  ) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const where: Prisma.UserWhereInput = { deletedAt: null };

    if (user.role === Role.SUPERVISOR) {
      const team = await this.prisma.supervisorTeam.findMany({
        where: { supervisorId: user.userId, removedAt: null },
        select: { employeeId: true },
      });
      where.id = { in: team.map((t) => t.employeeId) };
    } else if (user.role !== Role.ADMIN && user.role !== Role.HR) {
      throw new ForbiddenException('Access denied');
    }

    if (query.department) {
      where.department = query.department;
    }

    if (query.isActive !== undefined) {
      where.isActive = query.isActive === 'true';
    }

    if (query.search) {
      where.OR = [
        { name: { contains: query.search, mode: 'insensitive' } },
        { employeeCode: { contains: query.search, mode: 'insensitive' } },
        { phone: { contains: query.search } },
      ];
    }

    const skip = (page - 1) * limit;
    const [items, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        skip,
        take: limit,
        orderBy: { name: 'asc' },
        select: {
          id: true,
          employeeCode: true,
          name: true,
          phone: true,
          role: true,
          department: true,
          isActive: true,
          deviceId: true,
          profilePhotoUrl: true,
          dateOfJoining: true,
          exitDate: true,
          createdAt: true,
        },
      }),
      this.prisma.user.count({ where }),
    ]);

    return {
      items,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async findOne(id: string) {
    const user = await this.prisma.user.findUnique({
      where: { id },
      select: {
        id: true,
        employeeCode: true,
        name: true,
        phone: true,
        role: true,
        department: true,
        isActive: true,
        deviceId: true,
        profilePhotoUrl: true,
        dateOfJoining: true,
        exitDate: true,
        createdAt: true,
        deletedAt: true,
        memberOfTeams: {
          where: { removedAt: null },
          include: {
            supervisor: { select: { id: true, name: true, phone: true } },
          },
        },
        salaryConfigs: {
          orderBy: { effectiveFrom: 'desc' },
          take: 1,
          select: {
            salaryType: true,
            monthlySalary: true,
            dailyRate: true,
            effectiveFrom: true,
          },
        },
      },
    });

    if (!user || user.deletedAt) {
      throw new NotFoundException('Employee not found');
    }

    return user;
  }

  async create(admin: AuthUser, dto: CreateEmployeeDto, ipAddress?: string) {
    const existing = await this.prisma.user.findUnique({
      where: { phone: dto.phone },
    });
    if (existing) {
      throw new ConflictException('Phone number already registered');
    }

    const dateOfJoining = dto.dateOfJoining ? this.toDateOnly(dto.dateOfJoining) : null;
    const exitDate = dto.exitDate ? this.toDateOnly(dto.exitDate) : null;
    this.assertEmploymentWindow(dateOfJoining, exitDate);

    const passwordHash = await bcrypt.hash(dto.password, 10);
    const employeeCode = dto.employeeCode?.trim() || `EMP-${ulid().slice(-6).toUpperCase()}`;
    return this.prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          id: ulid(),
          employeeCode,
          name: dto.name,
          phone: dto.phone,
          passwordHash,
          role: dto.role,
          department: dto.department,
          dateOfJoining,
          exitDate,
        },
        select: {
          id: true,
          employeeCode: true,
          name: true,
          phone: true,
          role: true,
          department: true,
          isActive: true,
          dateOfJoining: true,
          exitDate: true,
        },
      });

      if (dto.supervisorId) {
        await tx.supervisorTeam.create({
          data: {
            id: ulid(),
            supervisorId: dto.supervisorId,
            employeeId: created.id,
          },
        });
      }

      await tx.auditLog.create({
        data: {
          id: ulid(),
          userId: admin.userId,
          role: admin.role,
          action: 'USER_CREATED',
          module: 'EMPLOYEES',
          targetId: created.id,
          meta: { role: dto.role },
          ipAddress,
        },
      });

      return created;
    });
  }

  async update(
    admin: AuthUser,
    id: string,
    dto: UpdateEmployeeDto,
    ipAddress?: string,
  ) {
    // HR manages employment dates only; full profile/status edits remain Admin-only.
    if (admin.role === Role.HR) {
      const allowed = new Set(['dateOfJoining', 'exitDate']);
      const disallowed = Object.entries(dto).filter(
        ([key, value]) => value !== undefined && !allowed.has(key),
      );
      if (disallowed.length > 0) {
        throw new ForbiddenException('HR can only update employment dates');
      }
    }

    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.user.findUnique({
        where: { id },
        select: { dateOfJoining: true, exitDate: true },
      });
      if (!existing) {
        throw new NotFoundException('Employee not found');
      }

      const dateOfJoining =
        dto.dateOfJoining === undefined
          ? existing.dateOfJoining
          : this.toDateOnly(dto.dateOfJoining);
      const exitDate =
        dto.exitDate === undefined ? existing.exitDate : this.toDateOnly(dto.exitDate);
      this.assertEmploymentWindow(dateOfJoining, exitDate);

      const updated = await tx.user.update({
        where: { id },
        data: {
          name: dto.name,
          department: dto.department,
          isActive: dto.isActive,
          dateOfJoining,
          exitDate,
        },
        select: {
          id: true,
          employeeCode: true,
          name: true,
          phone: true,
          role: true,
          department: true,
          isActive: true,
          dateOfJoining: true,
          exitDate: true,
        },
      });

      await tx.auditLog.create({
        data: {
          id: ulid(),
          userId: admin.userId,
          role: admin.role,
          action: 'USER_UPDATED',
          module: 'EMPLOYEES',
          targetId: id,
          meta: {
            dateOfJoining: dateOfJoining ? dateOfJoining.toISOString().slice(0, 10) : null,
            exitDate: exitDate ? exitDate.toISOString().slice(0, 10) : null,
          },
          ipAddress,
        },
      });

      return updated;
    });
  }

  async assignRole(
    admin: AuthUser,
    id: string,
    dto: AssignRoleDto,
    ipAddress?: string,
  ) {
    if (id === admin.userId) {
      throw new ForbiddenException('Cannot modify your own role');
    }

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.user.update({
        where: { id },
        data: { role: dto.role },
        select: { id: true, name: true, role: true },
      });

      await tx.auditLog.create({
        data: {
          id: ulid(),
          userId: admin.userId,
          role: admin.role,
          action: 'ROLE_CHANGED',
          module: 'EMPLOYEES',
          targetId: id,
          meta: { newRole: dto.role },
          ipAddress,
        },
      });

      return updated;
    });
  }

  async assignSupervisor(
    admin: AuthUser,
    employeeId: string,
    dto: AssignSupervisorDto,
    ipAddress?: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
      await tx.supervisorTeam.updateMany({
        where: { employeeId, removedAt: null },
        data: { removedAt: new Date() },
      });

      const assignment = await tx.supervisorTeam.create({
        data: {
          id: ulid(),
          supervisorId: dto.supervisorId,
          employeeId,
        },
      });

      await tx.auditLog.create({
        data: {
          id: ulid(),
          userId: admin.userId,
          role: admin.role,
          action: 'SUPERVISOR_ASSIGNED',
          module: 'EMPLOYEES',
          targetId: employeeId,
          meta: { supervisorId: dto.supervisorId },
          ipAddress,
        },
      });

      return assignment;
    });
  }

  async createSalaryConfig(
    admin: AuthUser,
    employeeId: string,
    dto: CreateSalaryConfigDto,
    ipAddress?: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const config = await tx.salaryConfig.create({
        data: {
          id: ulid(),
          employeeId,
          salaryType: dto.salaryType,
          monthlySalary:
            dto.monthlySalary !== undefined
              ? new Prisma.Decimal(dto.monthlySalary)
              : null,
          dailyRate:
            dto.dailyRate !== undefined
              ? new Prisma.Decimal(dto.dailyRate)
              : null,
          effectiveFrom: new Date(`${dto.effectiveFrom}T00:00:00.000Z`),
          createdBy: admin.userId,
        },
      });

      await tx.auditLog.create({
        data: {
          id: ulid(),
          userId: admin.userId,
          role: admin.role,
          action: 'SALARY_CONFIG_CREATED',
          module: 'EMPLOYEES',
          targetId: employeeId,
          meta: { salaryType: dto.salaryType, effectiveFrom: dto.effectiveFrom },
          ipAddress,
        },
      });

      return config;
    });
  }

  async resetDeviceBinding(
    admin: AuthUser,
    employeeId: string,
    reason?: string,
    ipAddress?: string,
  ) {
    if (admin.role !== Role.ADMIN) {
      throw new ForbiddenException('Only ADMIN can reset device bindings');
    }
    if (admin.userId === employeeId) {
      throw new ForbiddenException('Cannot reset your own device binding');
    }

    const target = await this.prisma.user.findUnique({
      where: { id: employeeId },
      select: { id: true, employeeCode: true, deletedAt: true },
    });
    if (!target || target.deletedAt) {
      throw new NotFoundException('Employee not found');
    }

    return this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: employeeId },
        data: { deviceId: null },
      });

      await tx.refreshToken.updateMany({
        where: { userId: employeeId, revokedAt: null },
        data: { revokedAt: new Date() },
      });

      await tx.auditLog.create({
        data: {
          id: ulid(),
          userId: admin.userId,
          role: admin.role,
          action: 'DEVICE_BINDING_RESET',
          module: 'ADMIN',
          targetId: employeeId,
          meta: {
            employeeCode: target.employeeCode,
            reason: reason ?? null,
          },
          ipAddress,
        },
      });

      return { reset: true, employeeId };
    });
  }

  async getAuditLogs(query: { module?: string; action?: string; page?: number; limit?: number }) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 30;
    const where: Prisma.AuditLogWhereInput = {};
    if (query.module) where.module = query.module;
    if (query.action) where.action = query.action;

    const [items, total] = await Promise.all([
      this.prisma.auditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.auditLog.count({ where }),
    ]);

    const userIds = Array.from(new Set(items.map((i) => i.userId).filter(Boolean)));
    const users = userIds.length
      ? await this.prisma.user.findMany({
          where: { id: { in: userIds } },
          select: { id: true, name: true, employeeCode: true, role: true },
        })
      : [];
    const userMap = new Map(users.map((u) => [u.id, u]));

    const enrichedItems = items.map((item) => ({
      ...item,
      actor: userMap.get(item.userId) ?? null,
    }));

    return {
      items: enrichedItems,
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }
}
