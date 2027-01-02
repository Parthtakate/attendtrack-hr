import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  ConflictException,
  BadRequestException,
} from '@nestjs/common';
import { Prisma, Role, SalaryType } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { ulid } from 'ulid';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { finalizedPayrollMonths } from '../../common/payroll-period';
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
  private toDateOnly(
    value: string | null,
    message = 'Employment dates must be valid YYYY-MM-DD date-only values',
  ): Date | null {
    if (value === null) return null;
    const date = new Date(`${value}T00:00:00.000Z`);
    if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
      throw new BadRequestException(message);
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
        { englishName: { contains: query.search, mode: 'insensitive' } },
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
          englishName: true,
          phone: true,
          role: true,
          department: true,
          isActive: true,
          geofenceExempt: true,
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
        englishName: true,
        phone: true,
        role: true,
        department: true,
        isActive: true,
        geofenceExempt: true,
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
          where: { replacedAt: null },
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
    if (dto.employeeCode?.trim()) {
      const sameCode = await this.prisma.user.findUnique({
        where: { employeeCode: dto.employeeCode.trim() },
      });
      if (sameCode) {
        throw new ConflictException('Employee code already used');
      }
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
          englishName: dto.englishName,
          phone: dto.phone,
          passwordHash,
          role: dto.role,
          department: dto.department,
          geofenceExempt: dto.geofenceExempt ?? false,
          dateOfJoining,
          exitDate,
        },
        select: {
          id: true,
          employeeCode: true,
          name: true,
          englishName: true,
          phone: true,
          role: true,
          department: true,
          isActive: true,
          geofenceExempt: true,
          dateOfJoining: true,
          exitDate: true,
        },
      });

      if (dto.supervisorId) {
        await this.assertCanSupervise(tx, dto.supervisorId, created.id);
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
    }).catch((err: unknown) => {
      // Two taps at once: the first one has created the person.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException('Phone number or employee code already registered');
      }
      throw err;
    });
  }

  async update(
    admin: AuthUser,
    id: string,
    dto: UpdateEmployeeDto,
    ipAddress?: string,
  ) {
    // HR manages employment dates, the English name and the field-staff flag; other edits remain Admin-only.
    if (admin.role === Role.HR) {
      const allowed = new Set(['dateOfJoining', 'exitDate', 'englishName', 'geofenceExempt']);
      const disallowed = Object.entries(dto).filter(
        ([key, value]) => value !== undefined && !allowed.has(key),
      );
      if (disallowed.length > 0) {
        throw new ForbiddenException(
          'HR can only update employment dates, the English name and the field-staff flag',
        );
      }
    }
    // The signed-in admin must not lock themselves out.
    if (dto.isActive === false && id === admin.userId) {
      throw new BadRequestException({
        code: 'SELF_DEACTIVATE',
        message: 'You cannot deactivate your own account. Ask another admin.',
      });
    }

    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.user.findUnique({
        where: { id },
        select: { dateOfJoining: true, exitDate: true, englishName: true },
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
          englishName: dto.englishName,
          department: dto.department,
          isActive: dto.isActive,
          geofenceExempt: dto.geofenceExempt,
          dateOfJoining,
          exitDate,
        },
        select: {
          id: true,
          employeeCode: true,
          name: true,
          englishName: true,
          phone: true,
          role: true,
          department: true,
          isActive: true,
          geofenceExempt: true,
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
            ...(dto.englishName !== undefined && {
              englishName: { from: existing.englishName, to: dto.englishName },
            }),
          },
          ipAddress,
        },
      });

      // Someone employed for more or fewer days than a finalized payroll has paid for.
      const months = [
        ...(await this.finalizedBetween(tx, existing.dateOfJoining, dateOfJoining, 0)),
        ...(await this.finalizedBetween(tx, existing.exitDate, exitDate, 1)),
      ];
      return { ...updated, finalizedPayrollMonths: [...new Set(months)].sort() };
    });
  }

  /**
   * Finalized months with days that moving a date from one day to another adds or takes
   * away. No date means employed since ever or without end. The exit date itself is a day
   * of work, so its change starts one day later (`shift`).
   */
  private async finalizedBetween(
    tx: Prisma.TransactionClient,
    before: Date | null,
    after: Date | null,
    shift: 0 | 1,
  ): Promise<string[]> {
    if (before?.getTime() === after?.getTime()) return [];
    const DAY_MS = 86_400_000;
    const known = [before, after].filter((d) => d !== null).map((d) => d.getTime());
    const isOpen = known.length < 2;
    const first = isOpen && shift === 0 ? 0 : Math.min(...known) + shift * DAY_MS;
    const last = Math.max(...known) - (1 - shift) * DAY_MS;
    return finalizedPayrollMonths(
      tx,
      new Date(first),
      isOpen && shift === 1 ? undefined : new Date(last),
    );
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

      // An employee has no team: its people are free for another supervisor.
      const { count: teamMembersReleased } =
        dto.role === Role.EMPLOYEE
          ? await tx.supervisorTeam.updateMany({
              where: { supervisorId: id, removedAt: null },
              data: { removedAt: new Date() },
            })
          : { count: 0 };

      await tx.auditLog.create({
        data: {
          id: ulid(),
          userId: admin.userId,
          role: admin.role,
          action: 'ROLE_CHANGED',
          module: 'EMPLOYEES',
          targetId: id,
          meta: { newRole: dto.role, teamMembersReleased },
          ipAddress,
        },
      });

      return updated;
    });
  }

  /** The app offers supervisors, HR and admins. */
  private async assertCanSupervise(
    tx: Prisma.TransactionClient,
    supervisorId: string,
    employeeId: string,
  ): Promise<void> {
    if (supervisorId === employeeId) {
      throw new BadRequestException('A person cannot be their own supervisor');
    }
    const supervisor = await tx.user.findUnique({
      where: { id: supervisorId },
      select: { role: true, isActive: true, deletedAt: true },
    });
    if (!supervisor || supervisor.deletedAt || !supervisor.isActive) {
      throw new NotFoundException('Supervisor not found or inactive');
    }
    if (supervisor.role === Role.EMPLOYEE) {
      throw new BadRequestException('This person is not a supervisor. Change their role first.');
    }
  }

  async assignSupervisor(
    admin: AuthUser,
    employeeId: string,
    dto: AssignSupervisorDto,
    ipAddress?: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const employee = await tx.user.findUnique({
        where: { id: employeeId },
        select: { deletedAt: true },
      });
      if (!employee || employee.deletedAt) {
        throw new NotFoundException('Employee not found');
      }
      await this.assertCanSupervise(tx, dto.supervisorId, employeeId);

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
    const effectiveFrom = this.toDateOnly(
      dto.effectiveFrom,
      'The start date of the salary does not exist',
    )!;
    const isMonthly = dto.salaryType === SalaryType.MONTHLY_FIXED;
    const dateTaken = () =>
      new ConflictException({
        code: 'SALARY_DATE_TAKEN',
        message: `There is already a salary entry from ${dto.effectiveFrom}`,
      });

    const save = this.prisma.$transaction(async (tx) => {
      // Waits for a payroll that is being finalized, which locks everyone's row as well.
      await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${employeeId} FOR UPDATE`;
      const employee = await tx.user.findUnique({ where: { id: employeeId } });
      if (!employee || employee.deletedAt) {
        throw new NotFoundException('Employee not found');
      }
      const existing = await tx.salaryConfig.findFirst({
        where: { employeeId, effectiveFrom, replacedAt: null },
      });
      if (existing && !dto.replaceExisting) throw dateTaken();
      if (existing) {
        await tx.salaryConfig.update({
          where: { id: existing.id },
          data: { replacedAt: new Date() },
        });
      }
      const config = await tx.salaryConfig.create({
        data: {
          id: ulid(),
          employeeId,
          salaryType: dto.salaryType,
          monthlySalary: isMonthly ? new Prisma.Decimal(dto.monthlySalary!) : null,
          dailyRate: isMonthly ? null : new Prisma.Decimal(dto.dailyRate!),
          effectiveFrom,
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
          meta: {
            salaryType: dto.salaryType,
            effectiveFrom: dto.effectiveFrom,
            ...(existing ? { replacedEntryId: existing.id } : {}),
          },
          ipAddress,
        },
      });

      const next = await tx.salaryConfig.findFirst({
        where: { employeeId, replacedAt: null, effectiveFrom: { gt: effectiveFrom } },
        orderBy: { effectiveFrom: 'asc' },
      });
      const lastDay = next ? new Date(next.effectiveFrom.getTime() - 86_400_000) : undefined;
      const months = await finalizedPayrollMonths(tx, effectiveFrom, lastDay);
      return { ...config, finalizedPayrollMonths: months };
    });
    return save.catch((err: unknown) => {
      // Two entries for the same date at the same moment; the database lets one through.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw dateTaken();
      }
      throw err;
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
