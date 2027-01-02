import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { LeaveStatus, LeaveType, Prisma, Role } from '@prisma/client';
import { ulid } from 'ulid';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { LeaveAllowanceDto, LeaveBalanceQueryDto, PAID_LEAVE_TYPES } from './dto/leaves.dto';
import { dayShare, daysPerYear } from './leave-days';

export interface LeaveBalanceView {
  leaveType: LeaveType;
  year: number;
  /** False until HR has set an allowance; the employee cannot take this leave before. */
  isSet: boolean;
  totalAllowed: number;
  used: number;
  /** Asked for, but not decided yet. */
  pending: number;
  available: number;
}

/** Allowances per person, leave type and calendar year. */
@Injectable()
export class LeaveBalancesService {
  constructor(private readonly prisma: PrismaService) {}

  /** One entry per paid leave type for each of these people, set or not. */
  async forEmployees(
    db: Prisma.TransactionClient,
    employeeIds: string[],
    year: number,
  ): Promise<Map<string, LeaveBalanceView[]>> {
    const [rows, pendingLeaves] = await Promise.all([
      db.leaveBalance.findMany({ where: { employeeId: { in: employeeIds }, year } }),
      db.leave.findMany({
        where: {
          employeeId: { in: employeeIds },
          status: LeaveStatus.PENDING,
          type: { not: LeaveType.UNPAID },
          deletedAt: null,
        },
        select: { employeeId: true, type: true, isHalfDay: true, countedDates: true },
      }),
    ]);

    return new Map(
      employeeIds.map((employeeId) => [
        employeeId,
        PAID_LEAVE_TYPES.map((leaveType) => {
          const row = rows.find(
            (r) => r.employeeId === employeeId && r.leaveType === leaveType,
          );
          const pending = pendingLeaves
            .filter((l) => l.employeeId === employeeId && l.type === leaveType)
            .reduce(
              (sum, l) => sum + (daysPerYear(l.countedDates, dayShare(l)).get(year) ?? 0),
              0,
            );
          const totalAllowed = row?.totalAllowed ?? 0;
          const used = row?.used ?? 0;
          return {
            leaveType,
            year,
            isSet: typeof row?.totalAllowed === 'number',
            totalAllowed,
            used,
            pending,
            available: Math.max(0, totalAllowed - used - pending),
          };
        }),
      ]),
    );
  }

  /**
   * Refuses paid leave that is more than what is left. Call it while the employee is
   * locked, otherwise two requests can use the same days.
   */
  async assertEnough(
    tx: Prisma.TransactionClient,
    employeeId: string,
    leaveType: LeaveType,
    countedDates: string[],
    share: number,
    options: { keepPending: boolean },
  ): Promise<void> {
    if (leaveType === LeaveType.UNPAID) return;
    for (const [year, needed] of daysPerYear(countedDates, share)) {
      const balances = (await this.forEmployees(tx, [employeeId], year)).get(employeeId);
      const balance = balances?.find((b) => b.leaveType === leaveType);
      const name = `${leaveType.toLowerCase()} leave`;
      if (!balance?.isSet) {
        throw new ConflictException({
          code: 'LEAVE_ALLOWANCE_NOT_SET',
          message: `No ${name} has been set up for ${year} yet. HR has to do this first`,
        });
      }
      const left = options.keepPending
        ? balance.available
        : Math.max(0, balance.totalAllowed - balance.used);
      if (needed > left) {
        throw new ConflictException({
          code: 'INSUFFICIENT_LEAVE_BALANCE',
          message: `Not enough ${name} for ${year}. Needed: ${needed}, left: ${left}`,
        });
      }
    }
  }

  async charge(
    tx: Prisma.TransactionClient,
    employeeId: string,
    leaveType: LeaveType,
    countedDates: string[],
    share: number,
    direction: 1 | -1,
  ): Promise<void> {
    if (leaveType === LeaveType.UNPAID) return;
    for (const [year, days] of daysPerYear(countedDates, share)) {
      await tx.leaveBalance.update({
        where: { employeeId_year_leaveType: { employeeId, year, leaveType } },
        data: { used: { increment: direction * days } },
      });
    }
  }

  async getBalances(user: AuthUser, employeeId: string, year: number) {
    if (employeeId !== user.userId) {
      if (user.role === Role.EMPLOYEE) {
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
    }
    const person = await this.prisma.user.findUnique({
      where: { id: employeeId },
      select: { deletedAt: true },
    });
    if (!person || person.deletedAt) {
      throw new NotFoundException('Employee not found');
    }
    const balances = await this.forEmployees(this.prisma, [employeeId], year);
    return balances.get(employeeId)!;
  }

  async listBalances(query: LeaveBalanceQueryDto, year: number) {
    const search = query.search?.trim();
    const where: Prisma.UserWhereInput = {
      isActive: true,
      deletedAt: null,
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: 'insensitive' } },
              { employeeCode: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const [people, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        select: { id: true, name: true, employeeCode: true, department: true, role: true },
      }),
      this.prisma.user.count({ where }),
    ]);
    const balances = await this.forEmployees(this.prisma, people.map((p) => p.id), year);
    return {
      items: people.map((person) => ({ ...person, balances: balances.get(person.id)! })),
      meta: {
        total,
        page: query.page,
        limit: query.limit,
        totalPages: Math.ceil(total / query.limit),
      },
    };
  }

  async setAllowance(
    user: AuthUser,
    employeeId: string,
    dto: LeaveAllowanceDto,
    ipAddress?: string,
  ) {
    if (employeeId === user.userId) {
      throw new ForbiddenException('Your own leave must be set by another HR user or an admin');
    }
    this.assertHalfDays(dto);
    const key = {
      employeeId_year_leaveType: { employeeId, year: dto.year, leaveType: dto.leaveType },
    };
    await this.prisma.$transaction(async (tx) => {
      const employee = await lockEmployee(tx, employeeId, user.userId);
      if (!employee?.isActive) throw new NotFoundException('Employee not found');

      const previous = await tx.leaveBalance.findUnique({ where: key });
      const used = previous?.used ?? 0;
      if (dto.totalAllowed < used) {
        throw new ConflictException({
          code: 'ALLOWANCE_BELOW_USED',
          message: `${used} days are already used, so the allowance cannot be lower`,
        });
      }
      await tx.leaveBalance.upsert({
        where: key,
        update: { totalAllowed: dto.totalAllowed },
        create: {
          id: ulid(),
          employeeId,
          year: dto.year,
          leaveType: dto.leaveType,
          totalAllowed: dto.totalAllowed,
        },
      });
      await tx.auditLog.create({
        data: {
          id: ulid(),
          userId: user.userId,
          role: user.role,
          action: 'LEAVE_ALLOWANCE_SET',
          module: 'LEAVES',
          targetId: employeeId,
          meta: {
            year: dto.year,
            leaveType: dto.leaveType,
            previousAllowed: previous?.totalAllowed ?? null,
            totalAllowed: dto.totalAllowed,
          },
          ipAddress,
        },
      });
    });
    return this.getBalances(user, employeeId, dto.year);
  }

  /** Sets the allowance of everyone who has none yet; what was set by hand stays. */
  async setAllowanceForEveryone(user: AuthUser, dto: LeaveAllowanceDto, ipAddress?: string) {
    this.assertHalfDays(dto);
    return this.prisma.$transaction(async (tx) => {
      const people = await tx.user.findMany({
        where: {
          isActive: true,
          deletedAt: null,
          // Nobody can grant leave to themselves here either.
          id: { not: user.userId },
        },
        select: { id: true },
      });
      const employeeIds = people.map((person) => person.id);
      // Leave from before allowances existed has a balance without an allowance.
      const updated = await tx.leaveBalance.updateMany({
        where: {
          employeeId: { in: employeeIds },
          year: dto.year,
          leaveType: dto.leaveType,
          totalAllowed: null,
          used: { lte: dto.totalAllowed },
        },
        data: { totalAllowed: dto.totalAllowed },
      });
      const created = await tx.leaveBalance.createMany({
        data: employeeIds.map((employeeId) => ({
          id: ulid(),
          employeeId,
          year: dto.year,
          leaveType: dto.leaveType,
          totalAllowed: dto.totalAllowed,
        })),
        skipDuplicates: true,
      });
      const count = updated.count + created.count;
      await tx.auditLog.create({
        data: {
          id: ulid(),
          userId: user.userId,
          role: user.role,
          action: 'LEAVE_ALLOWANCE_SET_FOR_EVERYONE',
          module: 'LEAVES',
          meta: {
            year: dto.year,
            leaveType: dto.leaveType,
            totalAllowed: dto.totalAllowed,
            changed: count,
            alreadySet: people.length - count,
          },
          ipAddress,
        },
      });
      return { changed: count, alreadySet: people.length - count };
    });
  }

  private assertHalfDays(dto: LeaveAllowanceDto): void {
    if (!Number.isInteger(dto.totalAllowed * 2)) {
      throw new BadRequestException('Use whole or half days');
    }
  }
}

/**
 * Makes other leave changes and check-ins of this person wait until the transaction ends,
 * and waits for those that have already started. The person who decides is locked too, in
 * a fixed order, so that two people deciding about each other never block each other.
 */
export async function lockEmployee(
  tx: Prisma.TransactionClient,
  employeeId: string,
  deciderId: string,
): Promise<{ isActive: boolean } | undefined> {
  const rows = await tx.$queryRaw<Array<{ id: string; isActive: boolean }>>`
    SELECT "id", ("isActive" AND "deletedAt" IS NULL) AS "isActive" FROM "users"
    WHERE "id" IN (${employeeId}, ${deciderId})
    ORDER BY "id"
    FOR UPDATE`;
  return rows.find((row) => row.id === employeeId);
}
