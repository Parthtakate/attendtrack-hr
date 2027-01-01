import { AttendanceStatus, LeaveType, Prisma, Role, SalaryType } from '@prisma/client';
import { LEAVE_DEVICE_ID } from '../../common/shift';
import { calculateSalary, roundMoney, SalaryCalculation } from './payroll-calc';

const DAY_MS = 86_400_000;
const dateKey = (date: Date): string => date.toISOString().slice(0, 10);

export interface PayrollMonth {
  firstDay: Date;
  lastDay: Date;
  workingDays: number;
  nonWorkingDates: Set<string>;
  /** The current date in India (YYYY-MM-DD). Later days cannot be absent yet. */
  today: string;
}

export interface PayrollPerson {
  role: Role;
  isActive: boolean;
  deletedAt: Date | null;
  dateOfJoining: Date | null;
  exitDate: Date | null;
  /** Oldest first, up to the last day of the month. */
  salaryConfigs: Array<{
    salaryType: SalaryType;
    monthlySalary: Prisma.Decimal | number | null;
    dailyRate: Prisma.Decimal | number | null;
    effectiveFrom: Date;
  }>;
  attendances: Array<{
    date: Date;
    status: AttendanceStatus;
    checkOutAt: Date | null;
    deviceId: string;
  }>;
  leaves: Array<{ type: LeaveType; isHalfDay: boolean; startDate: Date; endDate: Date }>;
}

interface DayCounts {
  /** Working days within employment. */
  employedDays: number;
  presentDays: number;
  absentDays: number;
  halfAbsentDays: number;
  leaveDays: number;
  unpaidLeaveDays: number;
}

/** A part of the month with one salary; there is more than one after a raise. */
export interface SalaryPeriod extends DayCounts, SalaryCalculation {
  from: string;
  to: string;
  salaryType: SalaryType;
  /** Monthly salary or daily rate. */
  rate: number;
}

export interface PayrollResult extends DayCounts, SalaryCalculation {
  salaryType: SalaryType;
  rate: number;
  missingCheckOutDays: number;
  periods: SalaryPeriod[];
  notes: string[];
}

export type Eligibility =
  | { result: PayrollResult }
  /** Shown in the review, so that nobody is left out unnoticed. */
  | { excluded: string }
  /** Has nothing to do with this month, for example someone who left long ago. */
  | { notEmployed: true };

const amountOf = (entry: PayrollPerson['salaryConfigs'][number]): number =>
  Number(
    (entry.salaryType === SalaryType.DAILY_WAGE ? entry.dailyRate : entry.monthlySalary) ?? 0,
  );

const isAtWork = (status: AttendanceStatus) =>
  status === AttendanceStatus.PRESENT || status === AttendanceStatus.LATE;

/** One person's pay for one month. Uses only its input, so it can be repeated and checked. */
export function calculateMonth(person: PayrollPerson, month: PayrollMonth): Eligibility {
  const { firstDay, lastDay } = month;
  const attended = person.attendances.filter((a) => a.deviceId !== LEAVE_DEVICE_ID);
  const deactivated = !person.isActive || person.deletedAt !== null;

  // An admin who worked and has a salary was usually promoted after this month.
  const isAdmin = person.role === Role.ADMIN;
  if (isAdmin && person.salaryConfigs.length === 0) return { notEmployed: true };
  if (isAdmin && attended.length === 0 && person.leaves.length === 0) {
    return { excluded: 'Admins without attendance are not on payroll' };
  }
  if (person.dateOfJoining && person.dateOfJoining > lastDay) {
    return { excluded: `Joins on ${dateKey(person.dateOfJoining)}` };
  }
  if (person.exitDate && person.exitDate < firstDay) {
    return attended.length > 0
      ? { excluded: `Left on ${dateKey(person.exitDate)}, but has attendance in this month` }
      : { notEmployed: true };
  }
  if (deactivated && !person.exitDate && attended.length === 0 && person.leaves.length === 0) {
    return person.deletedAt
      ? { notEmployed: true }
      : { excluded: 'Deactivated without an exit date, and no attendance in this month' };
  }
  if (person.salaryConfigs.length === 0) {
    return { excluded: 'Missing salary configuration for period' };
  }

  const start =
    person.dateOfJoining && person.dateOfJoining > firstDay ? person.dateOfJoining : firstDay;
  const end = person.exitDate && person.exitDate < lastDay ? person.exitDate : lastDay;
  const attendanceOn = new Map(person.attendances.map((a) => [dateKey(a.date), a]));
  const periods: Array<{ entry: (typeof person.salaryConfigs)[number]; from: string; to: string } & DayCounts> = [];
  const missingCheckOuts: string[] = [];
  const leaveWithoutRequest: string[] = [];

  for (let time = start.getTime(); time <= end.getTime(); time += DAY_MS) {
    const date = new Date(time);
    const key = dateKey(date);
    // Before the first entry there is no other salary to use than the first one.
    const entry =
      person.salaryConfigs.filter((c) => c.effectiveFrom <= date).at(-1) ??
      person.salaryConfigs[0];
    let period = periods.at(-1);
    if (
      !period ||
      period.entry.salaryType !== entry.salaryType ||
      amountOf(period.entry) !== amountOf(entry)
    ) {
      period = {
        entry,
        from: key,
        to: key,
        employedDays: 0,
        presentDays: 0,
        absentDays: 0,
        halfAbsentDays: 0,
        leaveDays: 0,
        unpaidLeaveDays: 0,
      };
      periods.push(period);
    }
    period.to = key;

    // A day is filled with leave and work up to one day at most, so nothing counts twice.
    // Weekly offs and holidays are never leave and never an absence.
    const isWorkingDay = !month.nonWorkingDates.has(key);
    const leaveShare = (unpaid: boolean) =>
      person.leaves
        .filter((l) => (l.type === LeaveType.UNPAID) === unpaid)
        .filter((l) => l.startDate <= date && l.endDate >= date)
        .reduce((sum, l) => sum + (l.isHalfDay ? 0.5 : 1), 0);
    const unpaidLeave = isWorkingDay ? Math.min(1, leaveShare(true)) : 0;
    const paidLeave = isWorkingDay ? Math.min(1 - unpaidLeave, leaveShare(false)) : 0;
    const notOnLeave = 1 - unpaidLeave - paidLeave;

    const record = attendanceOn.get(key);
    let worked = 0;
    if (record && isAtWork(record.status)) worked = 1;
    if (record?.status === AttendanceStatus.HALF_DAY) worked = 0.5;
    worked = Math.min(worked, notOnLeave);
    period.presentDays += worked;
    if (
      record &&
      isAtWork(record.status) &&
      !record.checkOutAt &&
      record.deviceId !== LEAVE_DEVICE_ID &&
      key < month.today
    ) {
      missingCheckOuts.push(key);
    }
    if (!isWorkingDay) continue;

    period.employedDays += 1;
    period.unpaidLeaveDays += unpaidLeave;
    period.leaveDays += paidLeave;
    if (record?.status === AttendanceStatus.LEAVE) {
      if (notOnLeave > 0) leaveWithoutRequest.push(key);
      continue;
    }
    const isOver = key < month.today;
    const missed = record || isOver ? notOnLeave - worked : 0;
    if (missed === 1) period.absentDays += 1;
    if (missed === 0.5) period.halfAbsentDays += 1;
  }

  const calculated = periods.map(({ entry, ...counts }): SalaryPeriod => {
    const rate = amountOf(entry);
    return {
      ...counts,
      salaryType: entry.salaryType,
      rate,
      ...calculateSalary({
        ...counts,
        salaryType: entry.salaryType,
        monthlySalary: rate,
        dailyRate: rate,
        workingDays: month.workingDays,
      }),
    };
  });
  if (calculated.some((p) => p.rate <= 0)) {
    return { excluded: 'The salary entry has no amount' };
  }

  const notes: string[] = [];
  const firstEntry = dateKey(person.salaryConfigs[0].effectiveFrom);
  if (periods[0].from < firstEntry) {
    notes.push(`No salary entry before ${firstEntry}. That entry was used for the earlier days`);
  }
  if (missingCheckOuts.length > 0) {
    notes.push(`No check-out on ${missingCheckOuts.join(', ')}`);
  }
  if (leaveWithoutRequest.length > 0) {
    notes.push(
      `Marked as leave without a leave request on ${leaveWithoutRequest.join(', ')}. Not deducted`,
    );
  }
  if (isAdmin) notes.push('Is an admin now. Paid for attendance in this month');
  if (deactivated && !person.exitDate) notes.push('Deactivated without an exit date');
  const outside = attended
    .filter((a) => a.date < start || a.date > end)
    .map((a) => dateKey(a.date))
    .sort();
  if (outside.length > 0) {
    notes.push(`Attendance outside the employment dates is not paid: ${outside.join(', ')}`);
  }

  const total = (field: keyof DayCounts | keyof SalaryCalculation) =>
    roundMoney(calculated.reduce((sum, p) => sum + p[field], 0));
  const last = calculated[calculated.length - 1];
  return {
    result: {
      salaryType: last.salaryType,
      rate: last.rate,
      perDaySalary: last.perDaySalary,
      employedDays: total('employedDays'),
      presentDays: total('presentDays'),
      absentDays: total('absentDays'),
      halfAbsentDays: total('halfAbsentDays'),
      leaveDays: total('leaveDays'),
      unpaidLeaveDays: total('unpaidLeaveDays'),
      grossSalary: total('grossSalary'),
      absenceDeduction: total('absenceDeduction'),
      unpaidLeaveDeduction: total('unpaidLeaveDeduction'),
      deductionAmount: total('deductionAmount'),
      netPayable: total('netPayable'),
      missingCheckOutDays: missingCheckOuts.length,
      periods: calculated,
      notes,
    },
  };
}
