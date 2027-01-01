import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  AttendanceStatus,
  LeaveStatus,
  PayrollBatchStatus,
  Prisma,
  Role,
} from '@prisma/client';
import { ulid } from 'ulid';
import { PrismaService } from '../../prisma/prisma.service';
import { FcmService } from '../../common/notifications/fcm.service';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { LEAVE_DEVICE_ID, workedStatus } from '../../common/shift';
import { HolidaysService } from '../holidays/holidays.service';
import {
  ApproveLeaveDto,
  CancelLeaveDto,
  CreateLeaveDto,
  LeavePreviewDto,
  LeaveQueryDto,
  PAID_LEAVE_TYPES,
  RefuseLeaveDto,
  ShortenLeaveDto,
} from './dto/leaves.dto';
import { LeaveBalancesService, lockEmployee } from './leave-balances.service';
import {
  dateFromKey,
  dateKey,
  dateKeysBetween,
  dayShare,
  daysPerYear,
  periodsOverlap,
} from './leave-days';

/** Only guards against typing mistakes; the company has no rule about the length. */
const MAX_LEAVE_DAYS = 366;

const LEAVE_INCLUDE = {
  employee: { select: { id: true, name: true, employeeCode: true, department: true } },
  reviewer: { select: { id: true, name: true } },
  canceller: { select: { id: true, name: true } },
} satisfies Prisma.LeaveInclude;

type LeaveWithPeople = Prisma.LeaveGetPayload<{ include: typeof LEAVE_INCLUDE }>;

@Injectable()
export class LeavesService {
  private readonly logger = new Logger(LeavesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly fcmService: FcmService,
    private readonly holidaysService: HolidaysService,
    private readonly balances: LeaveBalancesService,
  ) {}

  /** What a request would use, so that the app never has to count days itself. */
  async preview(user: AuthUser, dto: LeavePreviewDto) {
    const { startDate, endDate } = this.parsePeriod(dto);
    this.assertHalfDayPeriod(dto);
    const countedDates = await this.workingDates(startDate, endDate);
    const share = dayShare(dto);
    const isPaid = (PAID_LEAVE_TYPES as readonly string[]).includes(dto.type);

    const balances = isPaid
      ? await Promise.all(
          [...daysPerYear(countedDates, share)].map(async ([year, needed]) => {
            const all = await this.balances.getBalances(user, user.userId, year);
            const { isSet, available } = all.find((b) => b.leaveType === dto.type)!;
            return { year, needed, isSet, available };
          }),
        )
      : [];

    return {
      days: countedDates.length * share,
      daysOff: dateKeysBetween(startDate, endDate).length - countedDates.length,
      balances,
    };
  }

  async apply(
    user: AuthUser,
    dto: CreateLeaveDto,
    idempotencyKey?: string,
    ipAddress?: string,
  ) {
    const { startDate, endDate } = this.parsePeriod(dto);
    this.assertHalfDayPeriod(dto);
    const period = {
      startDate,
      endDate,
      isHalfDay: dto.isHalfDay,
      halfDaySession: dto.isHalfDay ? (dto.halfDaySession ?? null) : null,
    };
    const countedDates = await this.workingDates(startDate, endDate);
    const share = dayShare(dto);

    const { response, isNew } = await this.changeLeaveOf(user, user.userId, async (tx, employee) => {
      if (idempotencyKey) {
        const earlier = await tx.idempotencyKey.findUnique({ where: { key: idempotencyKey } });
        if (earlier) {
          return { response: this.earlierResponse(user, earlier.response), isNew: false };
        }
      }
      if (!employee.isActive) {
        throw new ForbiddenException('Account is inactive');
      }
      if (countedDates.length === 0) {
        throw new BadRequestException({
          code: 'NO_WORKING_DAYS',
          message: 'These dates are days off, so no leave is needed',
        });
      }

      const others = await tx.leave.findMany({
        where: {
          employeeId: user.userId,
          deletedAt: null,
          status: { in: [LeaveStatus.PENDING, LeaveStatus.APPROVED] },
          startDate: { lte: endDate },
          endDate: { gte: startDate },
        },
      });
      if (others.some((other) => periodsOverlap(period, other))) {
        throw new ConflictException({
          code: 'OVERLAPPING_LEAVE',
          message: 'Leave request overlaps with an existing pending or approved leave',
        });
      }
      await this.assertNotWorked(tx, user.userId, countedDates, dto.isHalfDay);
      await this.balances.assertEnough(tx, user.userId, dto.type, countedDates, share, {
        keepPending: true,
      });

      const created = await tx.leave.create({
        data: {
          id: ulid(),
          employeeId: user.userId,
          type: dto.type,
          ...period,
          days: countedDates.length * share,
          countedDates,
          reason: dto.reason?.trim(),
          status: LeaveStatus.PENDING,
        },
        include: LEAVE_INCLUDE,
      });
      await this.audit(tx, user, 'LEAVE_SUBMITTED', created, {}, ipAddress);

      const response = this.toView(created);
      if (idempotencyKey) {
        await tx.idempotencyKey.create({
          data: {
            key: idempotencyKey,
            endpoint: 'POST /api/v1/leaves',
            statusCode: 201,
            response: response as unknown as Prisma.InputJsonValue,
          },
        });
      }
      return { response, isNew: true };
    });

    if (isNew) {
      await this.notifyReviewers(user, 'New Leave Request', response.id);
    }
    return response;
  }

  async findAll(user: AuthUser, query: LeaveQueryDto) {
    const where: Prisma.LeaveWhereInput = {
      deletedAt: null,
      employeeId: await this.visibleEmployees(user, query.employeeId),
    };
    if (query.status) {
      where.status = query.status;
    }
    if (query.cancelRequested !== undefined) {
      where.status = LeaveStatus.APPROVED;
      where.cancelRequestedAt = query.cancelRequested ? { not: null } : null;
    }
    if (query.month && query.year) {
      const start = new Date(Date.UTC(query.year, query.month - 1, 1));
      const end = new Date(Date.UTC(query.year, query.month, 1));
      where.startDate = { lt: end };
      where.endDate = { gte: start };
    }

    const [items, total] = await Promise.all([
      this.prisma.leave.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        include: LEAVE_INCLUDE,
      }),
      this.prisma.leave.count({ where }),
    ]);

    return {
      items: items.map((leave) => this.toView(leave)),
      meta: {
        total,
        page: query.page,
        limit: query.limit,
        totalPages: Math.ceil(total / query.limit),
      },
    };
  }

  /** One leave with everything that happened to it. */
  async findOne(user: AuthUser, leaveId: string) {
    const leave = await this.findLeave(this.prisma, leaveId);
    await this.visibleEmployees(user, leave.employeeId);

    const [events, balances] = await Promise.all([
      this.prisma.auditLog.findMany({
        where: { module: 'LEAVES', targetId: leaveId },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: {
          action: true,
          createdAt: true,
          meta: true,
          user: { select: { name: true } },
        },
      }),
      this.balances.forEmployees(
        this.prisma,
        [leave.employeeId],
        leave.startDate.getUTCFullYear(),
      ),
    ]);

    return {
      ...this.toView(leave),
      balance:
        balances.get(leave.employeeId)?.find((b) => b.leaveType === leave.type) ?? null,
      history: events.map((event) => {
        const meta = (event.meta ?? {}) as Record<string, unknown>;
        return {
          action: event.action,
          at: event.createdAt,
          by: event.user.name,
          note: meta.note ?? null,
          startDate: meta.startDate ?? null,
          endDate: meta.endDate ?? null,
          days: meta.days ?? null,
        };
      }),
    };
  }

  async approve(user: AuthUser, leaveId: string, dto: ApproveLeaveDto, ipAddress?: string) {
    const { employeeId, startDate, endDate } = await this.findLeaveToReview(user, leaveId);
    const countedDates = await this.workingDates(startDate, endDate);

    const approved = await this.changeLeaveOf(user, employeeId, async (tx) => {
      const leave = await this.findLeave(tx, leaveId);
      if (leave.status !== LeaveStatus.PENDING) {
        throw new ConflictException(`Cannot approve leave with status ${leave.status}`);
      }
      if (countedDates.length === 0) {
        throw new ConflictException('These dates are days off now, so no leave is needed');
      }
      const share = dayShare(leave);
      await this.assertNotWorked(tx, employeeId, countedDates, leave.isHalfDay);
      await this.balances.assertEnough(tx, employeeId, leave.type, countedDates, share, {
        keepPending: false,
      });
      await this.balances.charge(tx, employeeId, leave.type, countedDates, share, 1);
      // On a half day the employee still checks in for the other half.
      if (!leave.isHalfDay) {
        await this.markOnLeave(tx, employeeId, countedDates);
      }

      const updated = await tx.leave.update({
        where: { id: leaveId },
        data: {
          status: LeaveStatus.APPROVED,
          days: countedDates.length * share,
          countedDates,
          reviewedBy: user.userId,
          reviewNote: dto.reviewNote?.trim() || null,
          reviewedAt: new Date(),
        },
        include: LEAVE_INCLUDE,
      });
      await this.audit(tx, user, 'LEAVE_APPROVED', updated, { note: updated.reviewNote }, ipAddress);
      return updated;
    });

    await this.notifyEmployee(employeeId, 'Leave Approved', 'Your leave request has been approved.', leaveId);
    return this.withPayrollHint(approved, countedDates);
  }

  async reject(user: AuthUser, leaveId: string, dto: RefuseLeaveDto, ipAddress?: string) {
    const { employeeId } = await this.findLeaveToReview(user, leaveId);

    const rejected = await this.changeLeaveOf(user, employeeId, async (tx) => {
      const leave = await this.findLeave(tx, leaveId);
      if (leave.status !== LeaveStatus.PENDING) {
        throw new ConflictException(
          leave.status === LeaveStatus.APPROVED
            ? 'This leave is already approved. Cancel or shorten it instead'
            : `Cannot reject leave with status ${leave.status}`,
        );
      }
      const updated = await tx.leave.update({
        where: { id: leaveId },
        data: {
          status: LeaveStatus.REJECTED,
          reviewedBy: user.userId,
          reviewNote: dto.reviewNote.trim(),
          reviewedAt: new Date(),
        },
        include: LEAVE_INCLUDE,
      });
      await this.audit(tx, user, 'LEAVE_REJECTED', updated, { note: updated.reviewNote }, ipAddress);
      return updated;
    });

    await this.notifyEmployee(employeeId, 'Leave Rejected', 'Your leave request has been rejected.', leaveId);
    return this.toView(rejected);
  }

  /**
   * Employees withdraw a pending request at once, but approved leave is only cancelled
   * when HR agrees. HR and admins cancel approved leave of other people directly.
   */
  async cancel(user: AuthUser, leaveId: string, dto: CancelLeaveDto, ipAddress?: string) {
    const { employeeId } = await this.findLeave(this.prisma, leaveId);
    const isOwn = employeeId === user.userId;
    if (!isOwn && !this.isReviewer(user)) {
      throw new ForbiddenException('Only HR or an admin can cancel the leave of someone else');
    }
    const reason = dto.reason?.trim() || null;

    const { leave, wasApproved } = await this.changeLeaveOf(user, employeeId, async (tx) => {
      const current = await this.findLeave(tx, leaveId);
      const isApproved = current.status === LeaveStatus.APPROVED;
      const isPending = current.status === LeaveStatus.PENDING;
      if (!isApproved && !(isOwn && isPending)) {
        throw new ConflictException(
          isPending
            ? 'This leave is not approved yet. Reject it instead'
            : `Cannot cancel leave with status ${current.status}`,
        );
      }
      if (isApproved && !reason) {
        throw new BadRequestException('A reason is required');
      }

      if (isApproved && isOwn) {
        if (current.cancelRequestedAt) {
          throw new ConflictException('You have already asked HR to cancel this leave');
        }
        const requested = await tx.leave.update({
          where: { id: leaveId },
          data: { cancelRequestedAt: new Date(), cancelRequestReason: reason },
          include: LEAVE_INCLUDE,
        });
        await this.audit(tx, user, 'LEAVE_CANCEL_REQUESTED', requested, { note: reason }, ipAddress);
        return { leave: requested, wasApproved: false };
      }

      if (isApproved) {
        await this.release(tx, current, current.countedDates);
      }
      const cancelled = await tx.leave.update({
        where: { id: leaveId },
        data: {
          status: LeaveStatus.CANCELLED,
          cancelledBy: user.userId,
          cancelledAt: new Date(),
          cancelReason: reason,
        },
        include: LEAVE_INCLUDE,
      });
      await this.audit(tx, user, 'LEAVE_CANCELLED', cancelled, { note: reason }, ipAddress);
      return { leave: cancelled, wasApproved: isApproved };
    });

    if (!wasApproved) {
      if (leave.status === LeaveStatus.APPROVED) {
        await this.notifyReviewers(user, 'Leave Cancellation Request', leaveId);
      }
      return this.toView(leave);
    }
    await this.notifyEmployee(employeeId, 'Leave Cancelled', 'Your leave has been cancelled.', leaveId);
    return this.withPayrollHint(leave, leave.countedDates);
  }

  /** The leave stays as it is although the employee asked to cancel it. */
  async declineCancel(user: AuthUser, leaveId: string, dto: RefuseLeaveDto, ipAddress?: string) {
    const { employeeId } = await this.findLeaveToReview(user, leaveId);

    const kept = await this.changeLeaveOf(user, employeeId, async (tx) => {
      const leave = await this.findLeave(tx, leaveId);
      if (leave.status !== LeaveStatus.APPROVED || !leave.cancelRequestedAt) {
        throw new ConflictException('There is no open request to cancel this leave');
      }
      const updated = await tx.leave.update({
        where: { id: leaveId },
        data: { cancelRequestedAt: null, cancelRequestReason: null },
        include: LEAVE_INCLUDE,
      });
      await this.audit(tx, user, 'LEAVE_CANCEL_DECLINED', updated, { note: dto.reviewNote.trim() }, ipAddress);
      return updated;
    });

    await this.notifyEmployee(employeeId, 'Leave Not Cancelled', 'Your request to cancel leave was declined.', leaveId);
    return this.toView(kept);
  }

  /** Takes days off the start or the end of approved leave and gives them back. */
  async shorten(user: AuthUser, leaveId: string, dto: ShortenLeaveDto, ipAddress?: string) {
    const { startDate, endDate } = this.parsePeriod(dto);
    const { employeeId } = await this.findLeaveToReview(user, leaveId);

    const { leave, removedDates } = await this.changeLeaveOf(user, employeeId, async (tx) => {
      const current = await this.findLeave(tx, leaveId);
      if (current.status !== LeaveStatus.APPROVED) {
        throw new ConflictException(`Cannot shorten leave with status ${current.status}`);
      }
      if (current.isHalfDay) {
        throw new BadRequestException('A half day cannot be shortened. Cancel it instead');
      }
      const isSame = +startDate === +current.startDate && +endDate === +current.endDate;
      if (startDate < current.startDate || endDate > current.endDate || isSame) {
        throw new BadRequestException('The new dates must be a part of the approved leave');
      }
      const isKept = (key: string) => key >= dto.startDate && key <= dto.endDate;
      const countedDates = current.countedDates.filter(isKept);
      const removed = current.countedDates.filter((key) => !isKept(key));
      if (countedDates.length === 0) {
        throw new BadRequestException('No working day would be left. Cancel the leave instead');
      }
      await this.release(tx, current, removed);

      const updated = await tx.leave.update({
        where: { id: leaveId },
        data: {
          startDate,
          endDate,
          countedDates,
          days: countedDates.length,
          cancelRequestedAt: null,
          cancelRequestReason: null,
        },
        include: LEAVE_INCLUDE,
      });
      await this.audit(
        tx,
        user,
        'LEAVE_SHORTENED',
        updated,
        {
          note: dto.reason.trim(),
          previousStartDate: dateKey(current.startDate),
          previousEndDate: dateKey(current.endDate),
          previousDays: current.days,
        },
        ipAddress,
      );
      return { leave: updated, removedDates: removed };
    });

    await this.notifyEmployee(employeeId, 'Leave Shortened', 'The dates of your leave have changed.', leaveId);
    return this.withPayrollHint(leave, removedDates);
  }

  private parsePeriod(dto: { startDate: string; endDate: string }) {
    const parse = (key: string) => {
      const date = dateFromKey(key);
      // Also refuses dates like 31 February, which JavaScript moves to March.
      if (Number.isNaN(date.getTime()) || dateKey(date) !== key) {
        throw new BadRequestException('Enter a valid start and end date');
      }
      return date;
    };
    const startDate = parse(dto.startDate);
    const endDate = parse(dto.endDate);
    if (startDate > endDate) {
      throw new BadRequestException('The end date must not be before the start date');
    }
    if (startDate.getUTCFullYear() < 2020 || endDate.getUTCFullYear() > 2100) {
      throw new BadRequestException('Enter a valid start and end date');
    }
    if ((endDate.getTime() - startDate.getTime()) / 86_400_000 >= MAX_LEAVE_DAYS) {
      throw new BadRequestException('A single leave cannot be longer than a year');
    }
    return { startDate, endDate };
  }

  private assertHalfDayPeriod(dto: { isHalfDay: boolean; startDate: string; endDate: string }) {
    if (dto.isHalfDay && dto.startDate !== dto.endDate) {
      throw new BadRequestException('Half-day leave must be for a single date');
    }
  }

  /** The dates without weekly offs and holidays, by the same calendar as payroll. */
  private async workingDates(start: Date, end: Date): Promise<string[]> {
    const keys = dateKeysBetween(start, end);
    const months = [...new Set(keys.map((key) => key.slice(0, 7)))];
    const daysOff = new Set<string>();
    for (const month of months) {
      const [year, number] = month.split('-').map(Number);
      const info = await this.holidaysService.getMonthWorkingDays(year, number);
      info.nonWorkingDates.forEach((key) => daysOff.add(key));
    }
    return keys.filter((key) => !daysOff.has(key));
  }

  private isReviewer(user: AuthUser): boolean {
    return user.role === Role.HR || user.role === Role.ADMIN;
  }

  /** Whose leave this user may see; `undefined` means everyone's. */
  private async visibleEmployees(
    user: AuthUser,
    employeeId?: string,
  ): Promise<string | { in: string[] } | undefined> {
    if (employeeId === user.userId || this.isReviewer(user)) return employeeId;
    if (user.role === Role.SUPERVISOR) {
      const team = await this.prisma.supervisorTeam.findMany({
        where: { supervisorId: user.userId, removedAt: null },
        select: { employeeId: true },
      });
      const teamIds = team.map((t) => t.employeeId);
      if (!employeeId) return { in: teamIds };
      if (teamIds.includes(employeeId)) return employeeId;
      throw new ForbiddenException('Employee is not in your assigned team');
    }
    if (employeeId) {
      throw new ForbiddenException('Employees can only view their own leaves');
    }
    return user.userId;
  }

  private async findLeave(db: Prisma.TransactionClient, leaveId: string): Promise<LeaveWithPeople> {
    const leave = await db.leave.findUnique({
      where: { id: leaveId },
      include: LEAVE_INCLUDE,
    });
    if (!leave || leave.deletedAt) {
      throw new NotFoundException('Leave request not found');
    }
    return leave;
  }

  private async findLeaveToReview(user: AuthUser, leaveId: string): Promise<LeaveWithPeople> {
    if (!this.isReviewer(user)) {
      throw new ForbiddenException('Only HR or an admin can decide about leave');
    }
    const leave = await this.findLeave(this.prisma, leaveId);
    if (leave.employeeId === user.userId) {
      throw new ForbiddenException({
        code: 'OWN_LEAVE',
        message: 'Your own leave must be reviewed by another HR user or an admin',
      });
    }
    return leave;
  }

  /**
   * Runs a change while no other change to this person's leave can happen, so days are
   * never charged or given back twice. Read the leave again inside `work`.
   */
  private async changeLeaveOf<T>(
    user: AuthUser,
    employeeId: string,
    work: (tx: Prisma.TransactionClient, employee: { isActive: boolean }) => Promise<T>,
  ): Promise<T> {
    try {
      return await this.prisma.$transaction(
        async (tx) => {
          const employee = await lockEmployee(tx, employeeId, user.userId);
          if (!employee) throw new NotFoundException('Employee not found');
          return work(tx, employee);
        },
        { maxWait: 10_000, timeout: 15_000 },
      );
    } catch (err) {
      // A check-in for the same day was saved at the same moment.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictException('This was changed at the same time. Please try again');
      }
      throw err;
    }
  }

  /** Someone who worked that day cannot be on leave for the same time. */
  private async assertNotWorked(
    tx: Prisma.TransactionClient,
    employeeId: string,
    countedDates: string[],
    isHalfDay: boolean,
  ): Promise<void> {
    const otherHalf = isHalfDay
      ? await tx.leave.findFirst({
          where: {
            employeeId,
            deletedAt: null,
            status: LeaveStatus.APPROVED,
            isHalfDay: true,
            startDate: { in: countedDates.map(dateFromKey) },
          },
          select: { id: true },
        })
      : null;
    const canWorkOtherHalf = isHalfDay && !otherHalf;
    const worked = await tx.attendance.findFirst({
      where: {
        employeeId,
        deletedAt: null,
        deviceId: { not: LEAVE_DEVICE_ID },
        date: { in: countedDates.map(dateFromKey) },
        // Half a day of work fits with half a day of leave.
        ...(canWorkOtherHalf
          ? { status: AttendanceStatus.PRESENT, checkOutAt: { not: null } }
          : { status: { notIn: [AttendanceStatus.ABSENT, AttendanceStatus.LEAVE] } }),
      },
      orderBy: { date: 'asc' },
      select: { date: true },
    });
    if (worked) {
      throw new ConflictException({
        code: 'LEAVE_ATTENDANCE_CONFLICT',
        message: `There is attendance on ${dateKey(worked.date)}, so it cannot be leave`,
      });
    }
  }

  private async markOnLeave(
    tx: Prisma.TransactionClient,
    employeeId: string,
    countedDates: string[],
  ): Promise<void> {
    for (const date of countedDates.map(dateFromKey)) {
      await tx.attendance.upsert({
        where: { employeeId_date: { employeeId, date } },
        update: { status: AttendanceStatus.LEAVE, deletedAt: null },
        create: {
          id: ulid(),
          employeeId,
          date,
          checkInAt: date,
          checkInLat: new Prisma.Decimal(0),
          checkInLng: new Prisma.Decimal(0),
          checkInSelfie: 'LEAVE',
          deviceId: LEAVE_DEVICE_ID,
          status: AttendanceStatus.LEAVE,
        },
      });
    }
  }

  /** Gives back the days of approved leave and leaves the dates open, not absent. */
  private async release(
    tx: Prisma.TransactionClient,
    leave: LeaveWithPeople,
    countedDates: string[],
  ): Promise<void> {
    await this.balances.charge(tx, leave.employeeId, leave.type, countedDates, dayShare(leave), -1);
    if (leave.isHalfDay) return;

    const onLeave = {
      employeeId: leave.employeeId,
      status: AttendanceStatus.LEAVE,
      date: { in: countedDates.map(dateFromKey) },
    };
    await tx.attendance.updateMany({
      where: { ...onLeave, deviceId: LEAVE_DEVICE_ID },
      data: { deletedAt: new Date() },
    });
    const realRecords = await tx.attendance.findMany({
      where: { ...onLeave, deviceId: { not: LEAVE_DEVICE_ID } },
      select: { id: true, checkOutAt: true, workDurationMin: true },
    });
    for (const record of realRecords) {
      await tx.attendance.update({
        where: { id: record.id },
        data: { status: await this.statusWithoutLeave(tx, record) },
      });
    }
  }

  /** What a real record was before leave covered it: what HR decided last, or the time worked. */
  private async statusWithoutLeave(
    tx: Prisma.TransactionClient,
    record: { id: string; checkOutAt: Date | null; workDurationMin: number | null },
  ): Promise<AttendanceStatus> {
    const corrections = await tx.auditLog.findMany({
      where: { targetId: record.id, action: 'ATTENDANCE_MANUAL_UPDATE' },
      orderBy: { createdAt: 'desc' },
      select: { meta: true },
    });
    const decided = corrections
      .map((c) => (c.meta as { newStatus?: AttendanceStatus } | null)?.newStatus)
      .find((status) => status && status !== AttendanceStatus.LEAVE);
    if (decided) return decided;
    return record.checkOutAt ? workedStatus(record.workDurationMin ?? 0) : AttendanceStatus.PRESENT;
  }

  private async audit(
    tx: Prisma.TransactionClient,
    user: AuthUser,
    action: string,
    leave: LeaveWithPeople,
    extra: Prisma.InputJsonObject,
    ipAddress?: string,
  ): Promise<void> {
    await tx.auditLog.create({
      data: {
        id: ulid(),
        userId: user.userId,
        role: user.role,
        action,
        module: 'LEAVES',
        targetId: leave.id,
        meta: {
          employeeId: leave.employeeId,
          type: leave.type,
          startDate: dateKey(leave.startDate),
          endDate: dateKey(leave.endDate),
          isHalfDay: leave.isHalfDay,
          halfDaySession: leave.halfDaySession,
          days: leave.days,
          ...extra,
        },
        ipAddress,
      },
    });
  }

  private toView(leave: LeaveWithPeople) {
    const { countedDates: _countedDates, deletedAt: _deletedAt, ...view } = leave;
    return view;
  }

  /** Someone else's key must never return someone else's leave. */
  private earlierResponse(user: AuthUser, response: Prisma.JsonValue) {
    const earlier = response as unknown as ReturnType<LeavesService['toView']> | null;
    if (earlier?.employeeId !== user.userId) {
      throw new ConflictException({
        code: 'IDEMPOTENCY_KEY_REUSED',
        message: 'This request could not be repeated. Please try again',
      });
    }
    return earlier;
  }

  /** A finalized payroll never changes, so HR has to know that a new draft is needed. */
  private async withPayrollHint(leave: LeaveWithPeople, changedDates: string[]) {
    const months = [...new Set(changedDates.map((key) => key.slice(0, 7)))];
    const finalized = await this.prisma.payrollBatch.findMany({
      where: {
        status: PayrollBatchStatus.FINALIZED,
        OR: months.map((month) => ({
          year: Number(month.slice(0, 4)),
          month: Number(month.slice(5)),
        })),
      },
      select: { year: true, month: true },
    });
    const finalizedPayrollMonths = [
      ...new Set(finalized.map((b) => `${b.year}-${String(b.month).padStart(2, '0')}`)),
    ].sort();
    return { ...this.toView(leave), finalizedPayrollMonths };
  }

  private async notifyReviewers(user: AuthUser, title: string, leaveId: string): Promise<void> {
    await this.notify(title, 'A leave request is waiting for your decision.', leaveId, {
      // HR's own leave goes to the people who may decide about it.
      role: { in: user.role === Role.HR ? [Role.HR, Role.ADMIN] : [Role.HR] },
      id: { not: user.userId },
    });
  }

  private async notifyEmployee(
    employeeId: string,
    title: string,
    body: string,
    leaveId: string,
  ): Promise<void> {
    await this.notify(title, body, leaveId, { id: employeeId });
  }

  /** The text never says which kind of leave it is. A failed push changes nothing. */
  private async notify(
    title: string,
    body: string,
    leaveId: string,
    where: Prisma.UserWhereInput,
  ): Promise<void> {
    try {
      const people = await this.prisma.user.findMany({
        where: { ...where, isActive: true, deletedAt: null, fcmToken: { not: null } },
        select: { fcmToken: true },
      });
      const tokens = people.map((p) => p.fcmToken).filter((t): t is string => Boolean(t));
      if (tokens.length > 0) {
        await this.fcmService.sendToTokens(tokens, title, body, { leaveId });
      }
    } catch (err) {
      this.logger.warn(`Leave notification failed: ${err instanceof Error ? err.message : err}`);
    }
  }
}
