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
  PayrollBatchStatus,
  Prisma,
  Role,
  SalaryType,
} from '@prisma/client';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { ulid } from 'ulid';
import { PrismaService } from '../../prisma/prisma.service';
import { R2Service } from '../../common/storage/r2.service';
import { FcmService } from '../../common/notifications/fcm.service';
import { AppConfigService } from '../config/app-config.service';
import { HolidaysService } from '../holidays/holidays.service';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { GeneratePayrollDto } from './dto/payroll.dto';

export interface SalaryCalculationInput {
  salaryType: SalaryType;
  monthlySalary: number;
  dailyRate: number;
  workingDays: number;
  presentDays: number;
  absentDays: number;
  halfAbsentDays?: number;
  unpaidLeaveDays: number;
}

/** Consistent 2-decimal rounding for every payroll money value. */
export const roundMoney = (value: number): number => Number(value.toFixed(2));

export function calculateSalary(input: SalaryCalculationInput): {
  deductionAmount: number;
  netPayable: number;
  perDaySalary: number;
} {
  if (input.salaryType === SalaryType.DAILY_WAGE) {
    const netPayable = Math.max(0, roundMoney(input.dailyRate * input.presentDays));
    return { deductionAmount: 0, netPayable, perDaySalary: input.dailyRate };
  }

  // Monthly working days are the denominator. No calendar-day proration.
  // Keep full precision internally and round only final money values, so a
  // half day of 30,000 / 26 is 576.92 and two full days are 2,307.70.
  const exactPerDay = input.monthlySalary / input.workingDays;
  const perDaySalary = roundMoney(exactPerDay);
  const fullDayDeduction = perDaySalary;
  const halfDayDeduction = roundMoney(exactPerDay * 0.5);
  const totalDeduction = roundMoney(
    input.absentDays * fullDayDeduction +
      (input.halfAbsentDays ?? 0) * halfDayDeduction +
      input.unpaidLeaveDays * fullDayDeduction,
  );
  const netPayable = Math.max(0, roundMoney(input.monthlySalary - totalDeduction));
  return { deductionAmount: totalDeduction, netPayable, perDaySalary };
}

export interface SalaryStructureConfig {
  basicPct?: number;
  hraPct?: number;
  epfEnabled?: boolean;
  esiEnabled?: boolean;
}

export function calculateStatutoryBreakdown(
  grossEarnings: number,
  config: SalaryStructureConfig = {},
) {
  const basicPct = config.basicPct ?? 0.5;
  const hraPct = config.hraPct ?? 0.2;
  const basic = Number((grossEarnings * basicPct).toFixed(2));
  const hra = Number((grossEarnings * hraPct).toFixed(2));
  const allowances = Number((grossEarnings - basic - hra).toFixed(2));
  const epfBase = Math.min(basic, 15000);
  const epfEmployee = config.epfEnabled === false ? 0 : Number((epfBase * 0.12).toFixed(2));
  const epfEmployer = config.epfEnabled === false ? 0 : Number((epfBase * 0.12).toFixed(2));
  const esiEligible = config.esiEnabled !== false && grossEarnings > 0 && grossEarnings <= 21000;
  const esiEmployee = esiEligible ? Number((grossEarnings * 0.0075).toFixed(2)) : 0;
  const esiEmployer = esiEligible ? Number((grossEarnings * 0.0325).toFixed(2)) : 0;
  return {
    basic,
    hra,
    allowances,
    epfEmployee,
    epfEmployer,
    esiEmployee,
    esiEmployer,
    totalEmployeeDeductions: Number((epfEmployee + esiEmployee).toFixed(2)),
  };
}

@Injectable()
export class PayrollService {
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
    if (idempotencyKey) {
      const existing = await this.prisma.idempotencyKey.findUnique({
        where: { key: idempotencyKey },
      });
      if (existing) {
        return existing.response;
      }
    }

    const latestBatch = await this.prisma.payrollBatch.findFirst({
      where: { month: dto.month, year: dto.year },
      orderBy: { version: 'desc' },
    });
    const nextVersion = (latestBatch?.version ?? 0) + 1;

    const firstDay = new Date(Date.UTC(dto.year, dto.month - 1, 1));
    const lastDay = new Date(Date.UTC(dto.year, dto.month, 0));
    const nextMonthFirst = new Date(Date.UTC(dto.year, dto.month, 1));

    // Actual working days are derived from the India holiday calendar,
    // company holidays and configured weekly offs -- never from calendar days
    // and never hardcoded. This count is the salary denominator.
    const workingDayInfo = await this.holidaysService.getMonthWorkingDays(
      dto.year,
      dto.month,
    );
    if (workingDayInfo.workingDays <= 0) {
      throw new BadRequestException('Selected month has no working days');
    }
    const workingDays = workingDayInfo.workingDays;

    const employees = await this.prisma.user.findMany({
      where: { isActive: true, deletedAt: null, role: Role.EMPLOYEE },
      include: {
        salaryConfigs: {
          where: { effectiveFrom: { lte: lastDay } },
          orderBy: { effectiveFrom: 'desc' },
          take: 1,
        },
        attendances: {
          where: {
            deletedAt: null,
            date: { gte: firstDay, lt: nextMonthFirst },
          },
        },
        leaves: {
          where: {
            deletedAt: null,
            status: LeaveStatus.APPROVED,
            startDate: { lte: lastDay },
            endDate: { gte: firstDay },
          },
        },
      },
    });

    const mm = String(dto.month).padStart(2, '0');
    const uploadedKeys: string[] = [];
    const excludedEmployees: Array<{
      employeeId: string;
      name: string;
      employeeCode: string | null;
      reason: string;
    }> = [];
    const snapshotsData: Array<{
      id: string;
      employeeId: string;
      monthlySalary: Prisma.Decimal;
      workingDays: number;
      perDaySalary: Prisma.Decimal;
      presentDays: number;
      absentDays: number;
      halfAbsentDays: number;
      leaveDays: number;
      unpaidLeaveDays: number;
      deductionAmount: Prisma.Decimal;
      netPayable: Prisma.Decimal;
      basicAmount: Prisma.Decimal;
      hraAmount: Prisma.Decimal;
      allowancesAmount: Prisma.Decimal;
      epfEmployee: Prisma.Decimal;
      epfEmployer: Prisma.Decimal;
      esiEmployee: Prisma.Decimal;
      esiEmployer: Prisma.Decimal;
      policyVersion: number;
      basicPct: Prisma.Decimal;
      hraPct: Prisma.Decimal;
      allowancesPct: Prisma.Decimal;
      holidayCalendarVersion: string;
      workingDayBreakdown: Prisma.InputJsonValue;
      payslipKey: string;
    }> = [];

    try {
      for (const emp of employees) {
        const config = emp.salaryConfigs[0];
        if (!config) {
          excludedEmployees.push({
            employeeId: emp.id,
            name: emp.name,
            employeeCode: emp.employeeCode,
            reason: 'Missing salary configuration for period',
          });
          continue;
        }

        // Joining/exit dates are respected without any calendar-day proration:
        // days outside the employment window are simply not counted as losses.
        // IMPORTANT: use actual employment dates only. Account createdAt/deletedAt
        // are NOT used as employment-date substitutes (they represent account
        // lifecycle, not HR employment dates).
        const dayKey = (d: Date) => d.toISOString().slice(0, 10);
        const toDateOnlyUtc = (value: Date | string) => {
          const key = typeof value === 'string' ? value.slice(0, 10) : dayKey(value);
          return new Date(`${key}T00:00:00.000Z`);
        };
        const joiningRaw = (emp as any).dateOfJoining ?? null;
        const exitRaw = (emp as any).exitDate ?? null;
        const employmentStart = joiningRaw ? toDateOnlyUtc(joiningRaw) : null;
        const employmentEnd = exitRaw ? toDateOnlyUtc(exitRaw) : null;
        const withinEmployment = (d: Date) => {
          const day = toDateOnlyUtc(d);
          if (employmentStart && day < employmentStart) return false;
          if (employmentEnd && day > employmentEnd) return false;
          return true;
        };
        const maxDay = (...days: Date[]) =>
          days.reduce((latest, d) => (d > latest ? d : latest));
        const minDay = (...days: Date[]) =>
          days.reduce((earliest, d) => (d < earliest ? d : earliest));
        const addOneDay = (d: Date) => new Date(d.getTime() + 86_400_000);
        // HolidaysService returns a JSON-serializable date array. Keep the
        // internal Set for O(1) date checks without changing payroll behavior.
        const nonWorkingDates = new Set(workingDayInfo.nonWorkingDates);

        // Approved UNPAID leave is one deduction day per applicable working day.
        // Deduplicate overlapping leaves by calendar date so a date is never
        // counted twice, including against an attendance absence on that date.
        const unpaidLeaveByDate = new Map<string, number>();
        const effectiveStart = employmentStart && employmentStart > firstDay ? employmentStart : firstDay;
        const effectiveEnd = employmentEnd && employmentEnd < lastDay ? employmentEnd : lastDay;
        for (const l of emp.leaves.filter((x) => x.type === LeaveType.UNPAID)) {
          const overlapStart = maxDay(toDateOnlyUtc(l.startDate), effectiveStart);
          const overlapEnd = minDay(toDateOnlyUtc(l.endDate), effectiveEnd);
          if (overlapEnd < overlapStart) continue;
          if (l.isHalfDay) {
            const key = dayKey(overlapStart);
            if (!nonWorkingDates.has(key) && withinEmployment(overlapStart)) {
              unpaidLeaveByDate.set(key, Math.max(unpaidLeaveByDate.get(key) ?? 0, 0.5));
            }
            continue;
          }
          for (let d = overlapStart; d <= overlapEnd; d = addOneDay(d)) {
            const key = dayKey(d);
            // Holidays and weekly offs never cause a salary deduction.
            if (nonWorkingDates.has(key)) continue;
            if (!withinEmployment(d)) continue;
            unpaidLeaveByDate.set(key, Math.max(unpaidLeaveByDate.get(key) ?? 0, 1));
          }
        }
        const unpaidLeaveDates = new Set(unpaidLeaveByDate.keys());
        const unpaidLeaveDays = Array.from(unpaidLeaveByDate.values()).reduce(
          (sum, value) => sum + value,
          0,
        );

        const inScopeAttendances = emp.attendances.filter((a) =>
          withinEmployment(a.date),
        );
        const presentDays = inScopeAttendances.reduce((sum, a) => {
          if (a.status === AttendanceStatus.PRESENT) return sum + 1;
          if (a.status === AttendanceStatus.HALF_DAY) return sum + 0.5;
          return sum;
        }, 0);

        // An attendance absence on a date already covered by approved UNPAID
        // leave is skipped so the same date is never deducted twice.
        const absenceAttendances = inScopeAttendances.filter(
          (a) =>
            !unpaidLeaveDates.has(dayKey(a.date)) &&
            !nonWorkingDates.has(dayKey(a.date)),
        );
        const absentDays = absenceAttendances.filter(
          (a) => a.status === AttendanceStatus.ABSENT,
        ).length;
        const halfAbsentDays = absenceAttendances.filter(
          (a) => a.status === AttendanceStatus.HALF_DAY,
        ).length;

        const calcLeaveDays = (l: { startDate: Date; endDate: Date; isHalfDay: boolean }) => {
          if (l.isHalfDay) return 0.5;
          const overlapStart = maxDay(toDateOnlyUtc(l.startDate), effectiveStart);
          const overlapEnd = minDay(toDateOnlyUtc(l.endDate), effectiveEnd);
          if (overlapEnd < overlapStart) return 0;
          return Math.floor((overlapEnd.getTime() - overlapStart.getTime()) / 86_400_000) + 1;
        };

        const leaveDays = emp.leaves
          .filter((l) => l.type !== LeaveType.UNPAID)
          .reduce((sum, l) => sum + calcLeaveDays(l), 0);

        const monthlySalary = Number(config.monthlySalary ?? 0);
        const dailyRate = Number(config.dailyRate ?? 0);

        const calc = calculateSalary({
          salaryType: config.salaryType,
          monthlySalary,
          dailyRate,
          workingDays,
          presentDays,
          absentDays,
          halfAbsentDays,
          unpaidLeaveDays,
        });
        const deductionAmount = calc.deductionAmount;
        const netPayable = calc.netPayable;
        const perDaySalary =
          config.salaryType === SalaryType.DAILY_WAGE ? dailyRate : calc.perDaySalary;

        const policy = await this.appConfigService.getSalaryPolicy();
        const grossEarnings =
          config.salaryType === SalaryType.DAILY_WAGE ? netPayable : monthlySalary;
        const breakdown = calculateStatutoryBreakdown(grossEarnings, {
          basicPct: policy.basicPct / 100,
          hraPct: policy.hraPct / 100,
          epfEnabled: false,
          esiEnabled: false,
        });

        const pdfBytes = await this.buildPayslipPdf({
          employeeName: emp.name,
          employeeCode: emp.employeeCode ?? emp.id,
          department: emp.department ?? 'Field Operations',
          month: dto.month,
          year: dto.year,
          salaryType: config.salaryType,
          baseSalary: config.salaryType === SalaryType.DAILY_WAGE ? dailyRate : monthlySalary,
          workingDays,
          perDaySalary,
          weeklyOffCount: workingDayInfo.breakdown.weeklyOffCount,
          holidayCount:
            workingDayInfo.breakdown.indiaHolidayCount +
            workingDayInfo.breakdown.companyHolidayCount,
          holidayCalendarVersion: workingDayInfo.holidayCalendarVersion,
          presentDays,
          absentDays,
          halfAbsentDays,
          leaveDays,
          unpaidLeaveDays,
          deductionAmount,
          netPayable,
          basicAmount: breakdown.basic,
          hraAmount: breakdown.hra,
          allowancesAmount: breakdown.allowances,
        });

        const payslipKey = `payslips/${dto.year}/${mm}/${emp.id}-v${nextVersion}.pdf`;
        await this.r2Service.uploadPdf(payslipKey, Buffer.from(pdfBytes));
        uploadedKeys.push(payslipKey);

        snapshotsData.push({
          id: ulid(),
          employeeId: emp.id,
          monthlySalary: new Prisma.Decimal(
            config.salaryType === SalaryType.DAILY_WAGE ? dailyRate : monthlySalary,
          ),
          workingDays,
          perDaySalary: new Prisma.Decimal(perDaySalary),
          presentDays,
          absentDays,
          halfAbsentDays,
          leaveDays,
          unpaidLeaveDays,
          deductionAmount: new Prisma.Decimal(deductionAmount),
          netPayable: new Prisma.Decimal(netPayable),
          basicAmount: new Prisma.Decimal(breakdown.basic),
          hraAmount: new Prisma.Decimal(breakdown.hra),
          allowancesAmount: new Prisma.Decimal(breakdown.allowances),
          epfEmployee: new Prisma.Decimal(breakdown.epfEmployee),
          epfEmployer: new Prisma.Decimal(breakdown.epfEmployer),
          esiEmployee: new Prisma.Decimal(breakdown.esiEmployee),
          esiEmployer: new Prisma.Decimal(breakdown.esiEmployer),
          policyVersion: policy.version,
          basicPct: new Prisma.Decimal(policy.basicPct),
          hraPct: new Prisma.Decimal(policy.hraPct),
          allowancesPct: new Prisma.Decimal(policy.allowancesPct),
          holidayCalendarVersion: workingDayInfo.holidayCalendarVersion,
          workingDayBreakdown: workingDayInfo.breakdown as unknown as Prisma.InputJsonValue,
          payslipKey,
        });
      }

      const batch = await this.prisma.$transaction(async (tx) => {
        const createdBatch = await tx.payrollBatch.create({
          data: {
            id: ulid(),
            month: dto.month,
            year: dto.year,
            version: nextVersion,
            status: PayrollBatchStatus.DRAFT,
            generatedBy: user.userId,
            snapshots: {
              create: snapshotsData,
            },
          },
          include: { snapshots: true },
        });

        await tx.auditLog.create({
          data: {
            id: ulid(),
            userId: user.userId,
            role: user.role,
            action: 'PAYROLL_DRAFT_GENERATED',
            module: 'PAYROLL',
            targetId: createdBatch.id,
            meta: {
              month: dto.month,
              year: dto.year,
              version: nextVersion,
              employeeCount: snapshotsData.length,
              excludedCount: excludedEmployees.length,
              excludedEmployees,
            },
            ipAddress,
          },
        });

        if (idempotencyKey) {
          await tx.idempotencyKey.create({
            data: {
              key: idempotencyKey,
              endpoint: 'POST /api/v1/payroll/generate',
              statusCode: 201,
              response: createdBatch,
            },
          });
        }

        return {
          ...createdBatch,
          excludedCount: excludedEmployees.length,
          excludedEmployees,
        };
      });

      // Notify Admin users (non-blocking)
      try {
        const admins = await this.prisma.user.findMany({
          where: { role: Role.ADMIN, isActive: true, deletedAt: null, fcmToken: { not: null } },
          select: { fcmToken: true },
        });
        const tokens = admins.map((a) => a.fcmToken).filter((t): t is string => Boolean(t));
        await this.fcmService.sendToTokens(
          tokens,
          'Payroll Draft Generated',
          `Payroll draft for ${dto.month}/${dto.year} (v${nextVersion}) is ready for review.`,
          { batchId: batch.id },
        );
      } catch {
        // Notification failure must not roll back payroll
      }

      return batch;
    } catch (err) {
      for (const key of uploadedKeys) {
        await this.r2Service.deleteObject(key);
      }
      throw err;
    }
  }

  async listBatches() {
    return this.prisma.payrollBatch.findMany({
      orderBy: [{ year: 'desc' }, { month: 'desc' }, { version: 'desc' }],
    });
  }

  async getBatch(batchId: string) {
    const batch = await this.prisma.payrollBatch.findUnique({
      where: { id: batchId },
      include: { snapshots: true },
    });
    if (!batch) {
      throw new NotFoundException('Payroll batch not found');
    }
    return batch;
  }

  async finalizeBatch(user: AuthUser, batchId: string, ipAddress?: string) {
    const batch = await this.prisma.payrollBatch.findUnique({
      where: { id: batchId },
    });
    if (!batch) {
      throw new NotFoundException('Payroll batch not found');
    }
    if (batch.status === PayrollBatchStatus.FINALIZED) {
      throw new ConflictException({
        code: 'PAYROLL_FINALIZED_IMMUTABLE',
        message: 'Finalized payroll batch is immutable',
      });
    }

    const snapshotCount = await this.prisma.payrollSnapshot.count({
      where: { batchId },
    });
    if (snapshotCount === 0) {
      throw new BadRequestException(
        'Cannot finalize payroll batch with zero eligible employees',
      );
    }

    return this.prisma.$transaction(async (tx) => {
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
          ipAddress,
        },
      });

      return updated;
    });
  }

  async getPayslipSignedUrl(user: AuthUser, batchId: string, employeeId: string) {
    if (user.role === Role.EMPLOYEE && employeeId !== user.userId) {
      throw new ForbiddenException('Employees can only access their own payslips');
    }

    const snapshot = await this.prisma.payrollSnapshot.findFirst({
      where: { batchId, employeeId },
      include: { batch: { select: { status: true } } },
    });

    if (!snapshot || !snapshot.payslipKey) {
      throw new NotFoundException('Payslip not found');
    }

    if (
      user.role === Role.EMPLOYEE &&
      snapshot.batch.status !== PayrollBatchStatus.FINALIZED
    ) {
      throw new ForbiddenException('Payslip is only available after payroll finalization');
    }

    const signedUrl = await this.r2Service.getSignedUrl(snapshot.payslipKey, 3600);
    return { signedUrl, expiresInSeconds: 3600 };
  }

  async getEmployeePayslips(user: AuthUser, employeeId: string) {
    if (user.role === Role.EMPLOYEE && employeeId !== user.userId) {
      throw new ForbiddenException('Employees can only view their own payslips');
    }

    return this.prisma.payrollSnapshot.findMany({
      where: {
        employeeId,
        batch: { status: PayrollBatchStatus.FINALIZED },
      },
      include: {
        batch: {
          select: { id: true, month: true, year: true, version: true, generatedAt: true },
        },
      },
      orderBy: { batch: { generatedAt: 'desc' } },
    });
  }

  async buildPayslipPdf(params: {
    employeeName: string;
    employeeCode: string;
    department: string;
    month: number;
    year: number;
    salaryType: SalaryType;
    baseSalary: number;
    workingDays: number;
    perDaySalary?: number;
    weeklyOffCount?: number;
    holidayCount?: number;
    holidayCalendarVersion?: string;
    presentDays: number;
    absentDays: number;
    halfAbsentDays?: number;
    leaveDays: number;
    unpaidLeaveDays: number;
    deductionAmount: number;
    netPayable: number;
    basicAmount?: number;
    hraAmount?: number;
    allowancesAmount?: number;
  }): Promise<Uint8Array> {
    const doc = await PDFDocument.create();
    const page = doc.addPage([595, 842]);
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const bold = await doc.embedFont(StandardFonts.HelveticaBold);

    let y = 780;
    const draw = (text: string, isBold = false, size = 11) => {
      page.drawText(text, {
        x: 50,
        y,
        size,
        font: isBold ? bold : font,
        color: rgb(0.1, 0.1, 0.1),
      });
      y -= size + 10;
    };

    draw('AttendTrack HR — Payslip', true, 18);
    draw(`Period: ${String(params.month).padStart(2, '0')}/${params.year}`, false, 12);
    y -= 8;
    draw(`Employee: ${params.employeeName} (${params.employeeCode})`, true);
    draw(`Department: ${params.department}`);
    draw(`Salary Type: ${params.salaryType}`);
    draw(`Base Rate / Salary: INR ${params.baseSalary.toFixed(2)}`);
    if (params.basicAmount !== undefined && params.hraAmount !== undefined && params.allowancesAmount !== undefined) {
      draw(`  Basic: INR ${params.basicAmount.toFixed(2)}`);
      draw(`  HRA: INR ${params.hraAmount.toFixed(2)}`);
      draw(`  Allowances: INR ${params.allowancesAmount.toFixed(2)}`);
    }
    y -= 6;
    draw(`Working Days: ${params.workingDays}`);
    if (params.perDaySalary !== undefined) {
      draw(`Per-Day Salary: INR ${params.perDaySalary.toFixed(2)}`);
    }
    if (params.weeklyOffCount !== undefined || params.holidayCount !== undefined) {
      draw(
        `  Excludes ${params.weeklyOffCount ?? 0} weekly off(s) and ` +
          `${params.holidayCount ?? 0} holiday(s)`,
        false,
        9,
      );
    }
    if (params.holidayCalendarVersion) {
      draw(`  Holiday calendar: ${params.holidayCalendarVersion}`, false, 9);
    }
    draw(`Present Days: ${params.presentDays}`);
    draw(`Paid Leave Days: ${params.leaveDays}`);
    draw(`Full-Day Absences: ${params.absentDays}`);
    if (params.halfAbsentDays !== undefined) {
      draw(`Half-Day Absences: ${params.halfAbsentDays}`);
    }
    draw(`Unpaid Leave Days: ${params.unpaidLeaveDays}`);
    y -= 6;
    draw(`Total Deductions: INR ${params.deductionAmount.toFixed(2)}`);
    draw(`Net Payable: INR ${params.netPayable.toFixed(2)}`, true, 14);
    y -= 20;
    draw('This is a system-generated payslip.', false, 9);

    return doc.save();
  }
}
