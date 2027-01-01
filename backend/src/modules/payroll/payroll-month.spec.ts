import { AttendanceStatus, LeaveType, Role, SalaryType } from '@prisma/client';
import { LEAVE_DEVICE_ID } from '../../common/shift';
import { calculateMonth, PayrollPerson, PayrollResult } from './payroll-month';

const day = (key: string) => new Date(`${key}T00:00:00.000Z`);

/** November 2026: Sundays 1, 8, 15, 22 and 29, a holiday on the 24th, so 24 working days. */
const nonWorkingDates = new Set(
  ['01', '08', '15', '22', '24', '29'].map((d) => `2026-11-${d}`),
);
const month = {
  firstDay: day('2026-11-01'),
  lastDay: day('2026-11-30'),
  workingDays: 24,
  nonWorkingDates,
  today: '2026-12-05',
};
const allDays = Array.from({ length: 30 }, (_, i) => `2026-11-${String(i + 1).padStart(2, '0')}`);
const workDays = allDays.filter((d) => !nonWorkingDates.has(d));

const attended = (key: string, data: Partial<PayrollPerson['attendances'][number]> = {}) => ({
  date: day(key),
  status: AttendanceStatus.PRESENT as AttendanceStatus,
  checkOutAt: new Date(`${key}T12:30:00.000Z`) as Date | null,
  deviceId: 'dev-1',
  ...data,
});
const worked = (from = '2026-11-01', to = '2026-11-30', without: string[] = []) =>
  workDays.filter((d) => d >= from && d <= to && !without.includes(d)).map((d) => attended(d));
const monthly = (amount: number, from = '2026-01-01') => ({
  salaryType: SalaryType.MONTHLY_FIXED,
  monthlySalary: amount,
  dailyRate: null,
  effectiveFrom: day(from),
});
const daily = (amount: number, from = '2026-01-01') => ({
  salaryType: SalaryType.DAILY_WAGE,
  monthlySalary: null,
  dailyRate: amount,
  effectiveFrom: day(from),
});
const leave = (from: string, to = from, type: LeaveType = LeaveType.CASUAL, isHalfDay = false) => ({
  type,
  isHalfDay,
  startDate: day(from),
  endDate: day(to),
});

/** A salary of 24,000 makes a working day worth 1,000. */
const person = (data: Partial<PayrollPerson> = {}): PayrollPerson => ({
  role: Role.EMPLOYEE,
  isActive: true,
  deletedAt: null,
  dateOfJoining: null,
  exitDate: null,
  salaryConfigs: [monthly(24000)],
  attendances: [],
  leaves: [],
  ...data,
});
function pay(data: Partial<PayrollPerson>, period = month): PayrollResult {
  const outcome = calculateMonth(person(data), period);
  if (!('result' in outcome)) throw new Error(JSON.stringify(outcome));
  return outcome.result;
}

describe('calculateMonth', () => {
  describe('missing attendance', () => {
    it('gives the full salary for a full month', () => {
      expect(pay({ attendances: worked() })).toMatchObject({
        employedDays: 24,
        presentDays: 24,
        absentDays: 0,
        deductionAmount: 0,
        netPayable: 24000,
      });
    });

    it('gives nothing without any attendance or leave', () => {
      expect(pay({})).toMatchObject({ absentDays: 24, absenceDeduction: 24000, netPayable: 0 });
      // 1,250.0 and 1,153.85 do not add up to the salary; nothing may be left over.
      expect(pay({ salaryConfigs: [monthly(25001)] }).netPayable).toBe(0);
    });

    it('counts a working day without a record as absent, but no Sunday or holiday', () => {
      const attendances = worked(undefined, undefined, ['2026-11-03', '2026-11-04', '2026-11-05']);
      expect(pay({ attendances })).toMatchObject({
        absentDays: 3,
        absenceDeduction: 3000,
        netPayable: 21000,
      });
    });

    it('does not count today and later days as absent', () => {
      const result = pay(
        { attendances: worked(undefined, '2026-11-10') },
        { ...month, today: '2026-11-11' },
      );
      expect(result).toMatchObject({ absentDays: 0, netPayable: 24000 });
    });

    it('deducts half a day for a half day', () => {
      const attendances = [
        ...worked(undefined, undefined, ['2026-11-03']),
        attended('2026-11-03', { status: AttendanceStatus.HALF_DAY }),
      ];
      expect(pay({ attendances })).toMatchObject({
        presentDays: 23.5,
        halfAbsentDays: 1,
        netPayable: 23500,
      });
    });
  });

  describe('leave', () => {
    it.each([
      ['paid leave over a Sunday', leave('2026-11-06', '2026-11-09'), 3, 0, 0, 24000],
      ['unpaid leave over a Sunday', leave('2026-11-06', '2026-11-09', 'UNPAID'), 0, 3, 3000, 21000],
      ['leave on a holiday only', leave('2026-11-24', '2026-11-24', 'UNPAID'), 0, 0, 0, 24000],
    ])('%s', (_, taken, paidDays, unpaidDays, deducted, net) => {
      const onLeave = workDays.filter((d) => day(d) >= taken.startDate && day(d) <= taken.endDate);
      const attendances = [
        ...worked(undefined, undefined, onLeave),
        // The records that approving a leave creates.
        ...onLeave.map((d) =>
          attended(d, { status: 'LEAVE', deviceId: LEAVE_DEVICE_ID, checkOutAt: null }),
        ),
      ];
      const expected = {
        leaveDays: paidDays,
        unpaidLeaveDays: unpaidDays,
        absentDays: 0,
        unpaidLeaveDeduction: deducted,
        absenceDeduction: 0,
        netPayable: net,
      };
      expect(pay({ attendances, leaves: [taken] })).toMatchObject(expected);
      // The same without those records.
      const withoutRecords = attendances.filter((a) => a.deviceId !== LEAVE_DEVICE_ID);
      expect(pay({ attendances: withoutRecords, leaves: [taken] })).toMatchObject(expected);
    });

    it.each([
      ['worked the other half', 'HALF_DAY', 0, 23500],
      ['did not come at all', null, 1, 23000],
      ['is marked absent', 'ABSENT', 1, 23000],
    ])('half a day of unpaid leave when the person %s', (_, status, halfAbsentDays, net) => {
      const attendances = worked(undefined, undefined, ['2026-11-03']);
      if (status) attendances.push(attended('2026-11-03', { status: status as AttendanceStatus }));
      const leaves = [leave('2026-11-03', '2026-11-03', 'UNPAID', true)];
      expect(pay({ attendances, leaves })).toMatchObject({
        unpaidLeaveDays: 0.5,
        halfAbsentDays,
        netPayable: net,
      });
    });

    it('never deducts a day twice', () => {
      const attendances = [
        ...worked(undefined, undefined, ['2026-11-03']),
        attended('2026-11-03', { status: AttendanceStatus.ABSENT }),
      ];
      const leaves = [leave('2026-11-03', '2026-11-03', 'UNPAID'), leave('2026-11-03')];
      expect(pay({ attendances, leaves })).toMatchObject({
        absentDays: 0,
        leaveDays: 0,
        unpaidLeaveDays: 1,
        netPayable: 23000,
      });
    });

    it('does not deduct a day marked as leave without a request, but tells HR', () => {
      const attendances = [
        ...worked(undefined, undefined, ['2026-11-03']),
        attended('2026-11-03', { status: AttendanceStatus.LEAVE }),
      ];
      const result = pay({ attendances });
      expect(result.netPayable).toBe(24000);
      expect(result.notes).toEqual([
        'Marked as leave without a leave request on 2026-11-03. Not deducted',
      ]);
    });
  });

  describe('who is on the payroll', () => {
    it.each([Role.EMPLOYEE, Role.SUPERVISOR, Role.HR])('%s', (role) => {
      expect(pay({ role, attendances: worked() }).netPayable).toBe(24000);
    });

    it.each([
      [
        'an admin with a salary who did not work',
        { role: Role.ADMIN },
        'Admins without attendance are not on payroll',
      ],
      ['no salary entry', { salaryConfigs: [] }, 'Missing salary configuration for period'],
      ['a salary of 0', { salaryConfigs: [monthly(0)] }, 'The salary entry has no amount'],
      ['joining later', { dateOfJoining: day('2026-12-01') }, 'Joins on 2026-12-01'],
      [
        'deactivated and never there',
        { isActive: false },
        'Deactivated without an exit date, and no attendance in this month',
      ],
      [
        'attendance after leaving',
        { exitDate: day('2026-10-31'), attendances: worked('2026-11-02', '2026-11-02') },
        'Left on 2026-10-31, but has attendance in this month',
      ],
    ])('names the reason for %s', (_, data, reason) => {
      expect(calculateMonth(person(data), month)).toEqual({ excluded: reason });
    });

    it.each([
      ['left before the month', { exitDate: day('2026-10-31') }],
      ['an admin without a salary', { role: Role.ADMIN, salaryConfigs: [] }],
      ['deleted long ago', { isActive: false, deletedAt: day('2026-05-01') }],
    ])('does not mention someone who %s', (_, data) => {
      expect(calculateMonth(person(data), month)).toEqual({ notEmployed: true });
    });

    it('pays someone who became an admin later for the work before', () => {
      const result = pay({ role: Role.ADMIN, attendances: worked() });
      expect(result.netPayable).toBe(24000);
      expect(result.notes).toEqual(['Is an admin now. Paid for attendance in this month']);
    });

    it('pays a deactivated person for the days until the exit date', () => {
      const result = pay({
        isActive: false,
        deletedAt: day('2026-11-20'),
        exitDate: day('2026-11-14'),
        attendances: worked(undefined, '2026-11-14'),
      });
      expect(result).toMatchObject({ employedDays: 12, absentDays: 0, netPayable: 12000 });
    });
  });

  describe('part of a month', () => {
    it('pays from the joining date', () => {
      const data = { dateOfJoining: day('2026-11-16'), attendances: worked('2026-11-16') };
      expect(pay(data)).toMatchObject({
        employedDays: 12,
        grossSalary: 12000,
        absentDays: 0,
        netPayable: 12000,
      });
    });

    it('deducts absence only within the employment', () => {
      const data = {
        dateOfJoining: day('2026-11-16'),
        exitDate: day('2026-11-28'),
        attendances: worked('2026-11-17', '2026-11-28'),
      };
      expect(pay(data)).toMatchObject({ employedDays: 11, absentDays: 1, netPayable: 10000 });
    });

    it('does not pay attendance outside the employment, but tells HR', () => {
      const result = pay({ dateOfJoining: day('2026-11-16'), attendances: worked('2026-11-14') });
      expect(result.netPayable).toBe(12000);
      expect(result.notes).toEqual([
        'Attendance outside the employment dates is not paid: 2026-11-14',
      ]);
    });
  });

  describe('raise during the month', () => {
    const salaryConfigs = [monthly(24000), monthly(36000, '2026-11-16')];

    it('counts from its own date', () => {
      const result = pay({ salaryConfigs, attendances: worked() });
      // 12 days of 1,000 and 12 days of 1,500.
      expect(result).toMatchObject({ grossSalary: 30000, netPayable: 30000, rate: 36000 });
      expect(result.periods.map((p) => [p.from, p.to, p.rate, p.employedDays])).toEqual([
        ['2026-11-01', '2026-11-15', 24000, 12],
        ['2026-11-16', '2026-11-30', 36000, 12],
      ]);
    });

    it('deducts an absence at the salary of that day', () => {
      const before = worked(undefined, undefined, ['2026-11-03']);
      expect(pay({ salaryConfigs, attendances: before }).netPayable).toBe(29000);
      const after = worked(undefined, undefined, ['2026-11-17']);
      expect(pay({ salaryConfigs, attendances: after }).netPayable).toBe(28500);
    });

    it('does not split the month for an entry with the same amount', () => {
      const same = [monthly(18145.56), monthly(18145.56, '2026-11-05')];
      const result = pay({ salaryConfigs: same, attendances: worked() });
      expect(result.netPayable).toBe(18145.56);
      expect(result.periods).toHaveLength(1);
    });

    it('can change from a daily wage to a monthly salary', () => {
      const configs = [daily(800), monthly(24000, '2026-11-16')];
      expect(pay({ salaryConfigs: configs, attendances: worked() }).netPayable).toBe(
        12 * 800 + 12000,
      );
    });

    it('uses the first entry for days before it, and tells HR', () => {
      const result = pay({ salaryConfigs: [monthly(24000, '2026-11-10')], attendances: worked() });
      expect(result.netPayable).toBe(24000);
      expect(result.notes).toEqual([
        'No salary entry before 2026-11-10. That entry was used for the earlier days',
      ]);
    });
  });

  describe('daily wage', () => {
    it('pays the days worked, also without a check-out', () => {
      const attendances = [
        ...worked('2026-11-02', '2026-11-10'), // 8 days
        attended('2026-11-11', { checkOutAt: null }),
        attended('2026-11-12', { status: AttendanceStatus.LATE, checkOutAt: null }),
        attended('2026-11-13', { status: AttendanceStatus.HALF_DAY }),
        attended('2026-11-14', { status: AttendanceStatus.ABSENT }),
      ];
      const result = pay({ salaryConfigs: [daily(800)], attendances });
      expect(result).toMatchObject({
        presentDays: 10.5,
        netPayable: 8400,
        deductionAmount: 0,
        missingCheckOutDays: 2,
      });
      expect(result.notes).toEqual(['No check-out on 2026-11-11, 2026-11-12']);
    });

    it('pays work on a Sunday and nothing without attendance', () => {
      const sunday = { salaryConfigs: [daily(800)], attendances: [attended('2026-11-08')] };
      expect(pay(sunday).netPayable).toBe(800);
      expect(pay({ salaryConfigs: [daily(800)] }).netPayable).toBe(0);
    });
  });

  it('gives the same result every time', () => {
    const data = { attendances: worked(undefined, '2026-11-20'), leaves: [leave('2026-11-23')] };
    expect(pay(data)).toEqual(pay(data));
  });
});
