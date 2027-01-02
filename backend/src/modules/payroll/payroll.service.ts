import {
  Injectable,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  LeaveStatus,
  PayrollBatch,
  PayrollBatchStatus,
  PayrollSnapshot,
  Prisma,
  Role,
} from '@prisma/client';
import { ulid } from 'ulid';
import { PrismaService } from '../../prisma/prisma.service';
import { R2Service } from '../../common/storage/r2.service';
import { FcmService } from '../../common/notifications/fcm.service';
import { payrollName, payrollNameLabel } from '../../common/english-name';
import { lockPayrollMonth, lockPeople, monthKey } from '../../common/payroll-period';
import { AppConfigService } from '../config/app-config.service';
import { HolidaysService, WorkingDayBreakdown } from '../holidays/holidays.service';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { GeneratePayrollDto } from './dto/payroll.dto';
import { calculateStatutoryBreakdown } from './payroll-calc';
import { calculateMonth, PayrollResult } from './payroll-month';
import { createPayslipPdf } from './payslip-pdf';

const GENERATE_ENDPOINT = 'POST /api/v1/payroll/generate';
const employeeSelect = {
  id: true,
  name: true,
  englishName: true,
  employeeCode: true,
  department: true,
} as const;

export interface ExcludedEmployee {
  employeeId: string;
  name: string;
  employeeCode: string | null;
  reason: string;
}

type WorkingDayInfo = Awaited<ReturnType<HolidaysService['getMonthWorkingDays']>>;

interface Calculation {
  person: {
    id: string;
    name: string;
    englishName: string | null;
    employeeCode: string | null;
    department: string | null;
  };
  result: PayrollResult;
}

export interface Problem {
  code: string;
  message: string;
}

/** What decides about the pay. A draft is out of date when one of these is different now. */
const COMPARED = [
  'employedDays',
  'presentDays',
  'absentDays',
  'halfAbsentDays',
  'leaveDays',
  'unpaidLeaveDays',
  'grossSalary',
  'deductionAmount',
  'netPayable',
] as const;

const isSameResult = (snapshot: PayrollSnapshot, result: PayrollResult): boolean =>
  COMPARED.every((field) => Number(snapshot[field] ?? NaN) === Number(result[field]));

const todayInIndia = (): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());

const isMonthOver = (batch: { year: number; month: number }): boolean =>
  todayInIndia().slice(0, 7) > monthKey(batch.year, batch.month);

@Injectable()
export class PayrollService {
  private readonly logger = new Logger(PayrollService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly r2Service: R2Service,
    private readonly fcmService: FcmService,
    private readonly appConfigService: AppConfigService,
    private readonly holidaysService: HolidaysService,
  ) {}

  async generateDraft(
    user: AuthUser,
    dto: GeneratePayrollDto,
    idempotencyKey?: string,
    ipAddress?: string,
  ) {
    if (monthKey(dto.year, dto.month) > todayInIndia().slice(0, 7)) {
      throw new BadRequestException('This month has not started yet');
    }
    const repeated = await this.earlierDraft(user, idempotencyKey);
    if (repeated) return repeated;
    await this.correctedBatch(this.prisma, user, dto);

    const workingDayInfo = await this.workingDaysOf(dto);
    const { calculations, excludedEmployees } = await this.calculate(
      this.prisma,
      dto,
      workingDayInfo,
    );
    const policy = await this.appConfigService.getSalaryPolicy();
    const batchId = ulid();
    const mm = String(dto.month).padStart(2, '0');
    const uploadedKeys: string[] = [];
    const snapshotsData: Prisma.PayrollSnapshotUncheckedCreateWithoutBatchInput[] = [];

    try {
      for (const { person, result } of calculations) {
        const breakdown = calculateStatutoryBreakdown(result.grossSalary, {
          basicPct: policy.basicPct / 100,
          hraPct: policy.hraPct / 100,
          epfEnabled: false,
          esiEnabled: false,
        });
        const notes = [...result.notes];

        const employeeName = payrollName(person);
        if (!employeeName) notes.push('There is no payslip without an English name');

        let pdf: Uint8Array | null = null;
        try {
          const payslip = employeeName && await createPayslipPdf({
            employeeName,
            employeeCode: person.employeeCode ?? person.id,
            department: person.department ?? 'Field Operations',
            month: dto.month,
            year: dto.year,
            workingDays: workingDayInfo.workingDays,
            weeklyOffCount: workingDayInfo.breakdown.weeklyOffCount,
            holidayCount:
              workingDayInfo.breakdown.indiaHolidayCount +
              workingDayInfo.breakdown.companyHolidayCount,
            holidayCalendarVersion: workingDayInfo.holidayCalendarVersion,
            result,
            basicAmount: breakdown.basic,
            hraAmount: breakdown.hra,
            allowancesAmount: breakdown.allowances,
          });
          if (payslip) {
            pdf = payslip.bytes;
            if (payslip.hasMissingLetters) {
              notes.push('Some letters of the name or department cannot be printed on the payslip');
            }
          }
        } catch (err) {
          // One payslip must not stop the others. The review shows it, and the payroll
          // cannot be finalized without it.
          this.logger.error(
            `Payslip PDF failed: employee=${person.id}`,
            err instanceof Error ? err.stack : String(err),
          );
          notes.push('The payslip PDF could not be created');
        }

        // The batch id keeps two drafts made at the same time from sharing a file.
        const payslipKey = pdf
          ? `payslips/${dto.year}/${mm}/${person.id}-${batchId}.pdf`
          : null;
        if (pdf && payslipKey) {
          await this.r2Service.uploadPdf(payslipKey, Buffer.from(pdf));
          uploadedKeys.push(payslipKey);
        }

        snapshotsData.push({
          id: ulid(),
          employeeId: person.id,
          employeeName,
          salaryType: result.salaryType,
          monthlySalary: result.rate,
          workingDays: workingDayInfo.workingDays,
          perDaySalary: result.perDaySalary,
          employedDays: result.employedDays,
          presentDays: result.presentDays,
          absentDays: result.absentDays,
          halfAbsentDays: result.halfAbsentDays,
          leaveDays: result.leaveDays,
          unpaidLeaveDays: result.unpaidLeaveDays,
          grossSalary: result.grossSalary,
          absenceDeduction: result.absenceDeduction,
          unpaidLeaveDeduction: result.unpaidLeaveDeduction,
          deductionAmount: result.deductionAmount,
          netPayable: result.netPayable,
          salaryPeriods: result.periods as unknown as Prisma.InputJsonValue,
          missingCheckOutDays: result.missingCheckOutDays,
          notes,
          basicAmount: breakdown.basic,
          hraAmount: breakdown.hra,
          allowancesAmount: breakdown.allowances,
          epfEmployee: breakdown.epfEmployee,
          epfEmployer: breakdown.epfEmployer,
          esiEmployee: breakdown.esiEmployee,
          esiEmployer: breakdown.esiEmployer,
          policyVersion: policy.version,
          basicPct: policy.basicPct,
          hraPct: policy.hraPct,
          allowancesPct: policy.allowancesPct,
          holidayCalendarVersion: workingDayInfo.holidayCalendarVersion,
          workingDayBreakdown: workingDayInfo.breakdown as unknown as Prisma.InputJsonValue,
          payslipKey,
        });
      }

      const version = await this.prisma.$transaction(async (tx) => {
        await lockPayrollMonth(tx, dto.year, dto.month);
        const corrected = await this.correctedBatch(tx, user, dto);
        const latest = await tx.payrollBatch.findFirst({
          where: { month: dto.month, year: dto.year },
          orderBy: { version: 'desc' },
        });
        const nextVersion = (latest?.version ?? 0) + 1;

        await tx.payrollBatch.create({
          data: {
            id: batchId,
            month: dto.month,
            year: dto.year,
            version: nextVersion,
            status: PayrollBatchStatus.DRAFT,
            generatedBy: user.userId,
            correctsBatchId: corrected?.id,
            excludedEmployees: excludedEmployees as unknown as Prisma.InputJsonValue,
            snapshots: { create: snapshotsData },
          },
        });

        await tx.auditLog.create({
          data: {
            id: ulid(),
            userId: user.userId,
            role: user.role,
            action: 'PAYROLL_DRAFT_GENERATED',
            module: 'PAYROLL',
            targetId: batchId,
            meta: {
              month: dto.month,
              year: dto.year,
              version: nextVersion,
              correctsBatchId: corrected?.id ?? null,
              employeeCount: snapshotsData.length,
              excludedCount: excludedEmployees.length,
              excludedEmployees: excludedEmployees as unknown as Prisma.InputJsonValue,
            },
            ipAddress,
          },
        });

        if (idempotencyKey) {
          await tx.idempotencyKey.create({
            data: {
              key: `${user.userId}:${idempotencyKey}`,
              endpoint: GENERATE_ENDPOINT,
              statusCode: 201,
              // Only the id: salaries do not belong in a table for repeated requests.
              response: { id: batchId },
            },
          });
        }
        return nextVersion;
      });

      await this.tellAdmins(dto, version, batchId);
      return await this.getBatch(batchId);
    } catch (err) {
      // Only when it is certain that no payroll needs these files.
      const saved = await this.prisma.payrollBatch
        .findUnique({ where: { id: batchId }, select: { id: true } })
        .catch(() => 'unknown' as const);
      if (saved === null) {
        for (const key of uploadedKeys) {
          await this.r2Service.deleteObject(key);
        }
      }
      // The same request arrived twice at once; the other one has made the draft.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const other = await this.earlierDraft(user, idempotencyKey);
        if (other) return other;
      }
      throw err;
    }
  }

  async listBatches() {
    const batches = await this.prisma.payrollBatch.findMany({
      orderBy: [{ year: 'desc' }, { month: 'desc' }, { version: 'desc' }],
    });
    return batches.map(({ excludedEmployees: _, ...batch }) => batch);
  }

  /** The batch with everything HR needs for the review. */
  async getBatch(batchId: string) {
    const batch = await this.prisma.payrollBatch.findUnique({
      where: { id: batchId },
      include: {
        snapshots: { include: { employee: { select: employeeSelect } } },
      },
    });
    if (!batch) {
      throw new NotFoundException('Payroll batch not found');
    }
    const excluded = (batch.excludedEmployees ?? []) as unknown as ExcludedEmployee[];
    const names = await this.prisma.user.findMany({
      where: { id: { in: excluded.map((e) => e.employeeId) } },
      select: { id: true, name: true, englishName: true },
    });
    const excludedEmployees = excluded
      .map((e) => {
        const person = names.find((p) => p.id === e.employeeId);
        return person ? { ...e, name: payrollNameLabel(person) } : e;
      })
      .sort((a, b) => a.name.localeCompare(b.name));
    const snapshots = batch.snapshots
      .map(({ employee: { englishName, ...employee }, ...snapshot }) => ({
        ...snapshot,
        employee: {
          ...employee,
          name: snapshot.employeeName ?? payrollNameLabel({ name: employee.name, englishName }),
        },
      }))
      .sort((a, b) => a.employee.name.localeCompare(b.employee.name));
    return {
      ...batch,
      snapshots,
      excludedEmployees,
      excludedCount: excludedEmployees.length,
      isMonthOver: isMonthOver(batch),
      ...(await this.review(this.prisma, batch, await this.workingDaysOf(batch))),
    };
  }

  async finalizeBatch(user: AuthUser, batchId: string, ipAddress?: string) {
    const found = await this.prisma.payrollBatch.findUnique({ where: { id: batchId } });
    if (!found) {
      throw new NotFoundException('Payroll batch not found');
    }
    const workingDayInfo = await this.workingDaysOf(found);

    return this.prisma.$transaction(
      async (tx) => {
        await lockPayrollMonth(tx, found.year, found.month);
        await lockPeople(tx);
        const batch = await tx.payrollBatch.findUniqueOrThrow({
          where: { id: batchId },
          include: { snapshots: true },
        });
        const { snapshots, ...current } = batch;
        // Asked again, for example after a lost answer: it is done already.
        if (current.status === PayrollBatchStatus.FINALIZED) return current;

        const { problems } = await this.review(tx, batch, workingDayInfo);
        if (problems.length > 0) throw new ConflictException(problems[0]);

        const updated = await tx.payrollBatch.update({
          where: { id: batchId },
          data: { status: PayrollBatchStatus.FINALIZED },
        });
        await tx.auditLog.create({
          data: {
            id: ulid(),
            userId: user.userId,
            role: user.role,
            action: 'PAYROLL_FINALIZED',
            module: 'PAYROLL',
            targetId: batchId,
            meta: {
              month: batch.month,
              year: batch.year,
              version: batch.version,
              correctsBatchId: batch.correctsBatchId,
              employeeCount: snapshots.length,
            },
            ipAddress,
          },
        });
        return updated;
      },
      { timeout: 30_000 },
    );
  }

  /** HR and admins see everyone's payslips; everyone else only their own. */
  private static seesAllPayslips(role: string): boolean {
    return role === Role.HR || role === Role.ADMIN;
  }

  async getPayslipSignedUrl(user: AuthUser, batchId: string, employeeId: string) {
    if (!PayrollService.seesAllPayslips(user.role) && employeeId !== user.userId) {
      throw new ForbiddenException('You can only access your own payslips');
    }

    const snapshot = await this.prisma.payrollSnapshot.findFirst({
      where: { batchId, employeeId },
      include: { batch: { select: { status: true } } },
    });

    if (!snapshot || !snapshot.payslipKey) {
      throw new NotFoundException('Payslip not found');
    }

    if (
      !PayrollService.seesAllPayslips(user.role) &&
      snapshot.batch.status !== PayrollBatchStatus.FINALIZED
    ) {
      throw new ForbiddenException('Payslip is only available after payroll finalization');
    }

    const signedUrl = await this.r2Service.getSignedUrl(snapshot.payslipKey, 3600);
    return { signedUrl, expiresInSeconds: 3600 };
  }

  async getEmployeePayslips(user: AuthUser, employeeId: string) {
    if (!PayrollService.seesAllPayslips(user.role) && employeeId !== user.userId) {
      throw new ForbiddenException('You can only view your own payslips');
    }

    const payslips = await this.prisma.payrollSnapshot.findMany({
      where: {
        employeeId,
        batch: { status: PayrollBatchStatus.FINALIZED },
      },
      include: {
        batch: {
          select: {
            id: true,
            month: true,
            year: true,
            version: true,
            generatedAt: true,
            corrections: {
              where: { status: PayrollBatchStatus.FINALIZED },
              select: { id: true },
            },
          },
        },
      },
      orderBy: { batch: { generatedAt: 'desc' } },
    });
    return payslips.map(({ batch: { corrections, ...batch }, ...payslip }) => ({
      ...payslip,
      // Internal remarks for the review, not for the employee.
      notes: undefined,
      batch,
      isReplaced: corrections.length > 0,
    }));
  }

  private async workingDaysOf({ year, month }: { year: number; month: number }) {
    const finalized = await this.prisma.payrollSnapshot.findFirst({
      where: { batch: { year, month, status: PayrollBatchStatus.FINALIZED } },
      orderBy: { batch: { version: 'desc' } },
      select: { workingDayBreakdown: true },
    });
    const used = finalized?.workingDayBreakdown as unknown as WorkingDayBreakdown | null;

    // Actual working days are derived from the India holiday calendar,
    // company holidays and configured weekly offs -- never from calendar days
    // and never hardcoded. This count is the salary denominator.
    const workingDayInfo = await this.holidaysService.getMonthWorkingDays(
      year,
      month,
      used?.weeklyOffs && used.stateCode
        ? { weeklyOffs: used.weeklyOffs, stateCode: used.stateCode }
        : undefined,
    );
    if (workingDayInfo.workingDays <= 0) {
      throw new BadRequestException('Selected month has no working days');
    }
    return workingDayInfo;
  }

  /** Everyone's pay for a month from the current attendance, leave and salary entries. */
  private async calculate(
    db: Prisma.TransactionClient,
    { year, month }: { year: number; month: number },
    workingDayInfo: WorkingDayInfo,
  ) {
    const firstDay = new Date(Date.UTC(year, month - 1, 1));
    const lastDay = new Date(Date.UTC(year, month, 0));

    const people = await db.user.findMany({
      // Admins only when they have a salary entry, to say that they are left out.
      where: { OR: [{ role: { not: Role.ADMIN } }, { salaryConfigs: { some: {} } }] },
      orderBy: { name: 'asc' },
      select: {
        ...employeeSelect,
        role: true,
        isActive: true,
        deletedAt: true,
        dateOfJoining: true,
        exitDate: true,
        salaryConfigs: {
          where: { effectiveFrom: { lte: lastDay }, replacedAt: null },
          orderBy: { effectiveFrom: 'asc' },
        },
        attendances: {
          where: { deletedAt: null, date: { gte: firstDay, lte: lastDay } },
          select: { date: true, status: true, checkOutAt: true, deviceId: true },
        },
        leaves: {
          where: {
            deletedAt: null,
            status: LeaveStatus.APPROVED,
            startDate: { lte: lastDay },
            endDate: { gte: firstDay },
          },
          select: { type: true, isHalfDay: true, startDate: true, endDate: true },
        },
      },
    });

    const calculations: Calculation[] = [];
    const excludedEmployees: ExcludedEmployee[] = [];
    for (const person of people) {
      const outcome = calculateMonth(person, {
        firstDay,
        lastDay,
        workingDays: workingDayInfo.workingDays,
        nonWorkingDates: new Set(workingDayInfo.nonWorkingDates),
        today: todayInIndia(),
      });
      if ('result' in outcome) calculations.push({ person, result: outcome.result });
      if ('excluded' in outcome) {
        excludedEmployees.push({
          employeeId: person.id,
          name: payrollNameLabel(person),
          employeeCode: person.employeeCode,
          reason: outcome.excluded,
        });
      }
    }
    return { calculations, excludedEmployees };
  }

  /**
   * Compares a payroll with what the calculation gives now. A draft with problems cannot
   * be finalized; a finalized payroll with changes needs a correction.
   */
  private async review(
    db: Prisma.TransactionClient,
    batch: PayrollBatch & { snapshots: PayrollSnapshot[] },
    workingDayInfo: WorkingDayInfo,
  ) {
    const isDraft = batch.status === PayrollBatchStatus.DRAFT;
    const finalized = await db.payrollBatch.findFirst({
      where: { month: batch.month, year: batch.year, status: PayrollBatchStatus.FINALIZED },
      orderBy: { version: 'desc' },
      include: { snapshots: true },
    });
    // Older payrolls followed other rules, so comparing them would only confuse.
    const hasDetails = batch.snapshots.every((s) => s.salaryPeriods !== null);
    if (!isDraft && (finalized?.id !== batch.id || !hasDetails)) {
      return { changedEmployees: [], problems: [] };
    }

    const { calculations } = await this.calculate(db, batch, workingDayInfo);
    const saved = new Map(batch.snapshots.map((s) => [s.employeeId, s]));
    const current = new Map(calculations.map((c) => [c.person.id, c]));
    const changedEmployees = calculations
      .filter(({ person, result }) => {
        const snapshot = saved.get(person.id);
        return !snapshot || !isSameResult(snapshot, result);
      })
      .map(({ person, result }) => ({
        employeeId: person.id,
        name: payrollNameLabel(person),
        employeeCode: person.employeeCode,
        netPayable: result.netPayable,
      }));
    const missing = batch.snapshots.filter((s) => !current.has(s.employeeId));
    if (missing.length > 0) {
      const names = await db.user.findMany({
        where: { id: { in: missing.map((s) => s.employeeId) } },
        select: employeeSelect,
      });
      changedEmployees.push(
        ...names.map((p) => ({
          employeeId: p.id,
          name: payrollNameLabel(p),
          employeeCode: p.employeeCode,
          netPayable: 0,
        })),
      );
    }
    if (!isDraft) return { changedEmployees, problems: [] };

    const problems: Problem[] = [];
    const refuseIf = (condition: boolean, code: string, message: string) => {
      if (condition) problems.push({ code, message });
    };
    refuseIf(
      !isMonthOver(batch),
      'PAYROLL_MONTH_NOT_OVER',
      'This month is not over yet. It can be finalized after its last day',
    );
    refuseIf(
      !!finalized && finalized.id !== batch.correctsBatchId,
      'PAYROLL_PERIOD_FINALIZED',
      'This month is already finalized. An admin can generate a correction draft',
    );
    const newer = await db.payrollBatch.count({
      where: { month: batch.month, year: batch.year, version: { gt: batch.version } },
    });
    refuseIf(newer > 0, 'PAYROLL_DRAFT_REPLACED', 'There is a newer draft for this month. Use that one');
    refuseIf(
      batch.snapshots.length === 0,
      'PAYROLL_EMPTY',
      'There is no employee in this payroll',
    );
    const missedCheckOuts = calculations.reduce((sum, c) => sum + c.result.missingCheckOutDays, 0);
    refuseIf(
      missedCheckOuts > 0,
      'PAYROLL_MISSING_CHECK_OUTS',
      `Missing check-outs in this month: ${missedCheckOuts}. Add them under Missed Check-Outs, then generate a new draft`,
    );
    const missingNames = calculations.filter((c) => !payrollName(c.person)).length;
    refuseIf(
      missingNames > 0,
      'PAYROLL_ENGLISH_NAME_MISSING',
      `Missing English names: ${missingNames}. Enter them under Employee Details, then generate a new draft`,
    );
    refuseIf(
      calculations.some(({ person }) => {
        const name = payrollName(person);
        const snapshot = saved.get(person.id);
        return !!name && !!snapshot && snapshot.employeeName !== name;
      }),
      'PAYROLL_NAME_CHANGED',
      'A name has changed since this draft. Generate a new draft',
    );
    refuseIf(
      changedEmployees.length > 0,
      'PAYROLL_DRAFT_OUTDATED',
      'Attendance, leave or salary has changed since this draft. Generate a new draft',
    );
    refuseIf(
      batch.snapshots.some((s) => s.employeeName && !s.payslipKey),
      'PAYROLL_PAYSLIP_MISSING',
      'A payslip PDF could not be created. Correct the employee and generate a new draft',
    );
    refuseIf(
      !!finalized && finalized.id === batch.correctsBatchId && this.isSamePayroll(finalized, batch),
      'PAYROLL_NOTHING_CORRECTED',
      'This correction is the same as the finalized payroll. There is nothing to correct',
    );
    return { changedEmployees, problems };
  }

  private isSamePayroll(
    a: { snapshots: PayrollSnapshot[] },
    b: { snapshots: PayrollSnapshot[] },
  ): boolean {
    const other = new Map(b.snapshots.map((s) => [s.employeeId, s]));
    return (
      a.snapshots.length === b.snapshots.length &&
      a.snapshots.every((s) => {
        const match = other.get(s.employeeId);
        return (
          !!match &&
          s.employeeName === match.employeeName &&
          COMPARED.every((f) => Number(s[f] ?? NaN) === Number(match[f] ?? NaN))
        );
      })
    );
  }

  /** The finalized payroll that a new draft would correct. Only an admin may start one. */
  private async correctedBatch(
    db: Prisma.TransactionClient,
    user: AuthUser,
    { month, year }: { month: number; year: number },
  ) {
    const finalized = await db.payrollBatch.findFirst({
      where: { month, year, status: PayrollBatchStatus.FINALIZED },
      orderBy: { version: 'desc' },
      select: { id: true },
    });
    if (finalized && user.role !== Role.ADMIN) {
      throw new ConflictException({
        code: 'PAYROLL_PERIOD_FINALIZED',
        message: 'This month is already finalized. Only an admin can generate a correction draft',
      });
    }
    return finalized;
  }

  private async earlierDraft(user: AuthUser, idempotencyKey?: string) {
    if (!idempotencyKey) return null;
    const existing = await this.prisma.idempotencyKey.findUnique({
      // The key is tied to the person, so nobody can read another person's stored answer.
      where: { key: `${user.userId}:${idempotencyKey}` },
    });
    if (existing?.endpoint !== GENERATE_ENDPOINT) return null;
    return this.getBatch((existing.response as { id: string }).id);
  }

  private async tellAdmins(dto: GeneratePayrollDto, version: number, batchId: string) {
    try {
      const admins = await this.prisma.user.findMany({
        where: { role: Role.ADMIN, isActive: true, deletedAt: null, fcmToken: { not: null } },
        select: { fcmToken: true },
      });
      const tokens = admins.map((a) => a.fcmToken).filter((t): t is string => Boolean(t));
      await this.fcmService.sendToTokens(
        tokens,
        'Payroll Draft Generated',
        `Payroll draft for ${dto.month}/${dto.year} (v${version}) is ready for review.`,
        { batchId },
      );
    } catch {
      // Notification failure must not roll back payroll
    }
  }
}
