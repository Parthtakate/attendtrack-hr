import { HalfDaySession } from '@prisma/client';
import {
  dateFromKey,
  dateKeysBetween,
  dayShare,
  daysPerYear,
  LeavePeriod,
  periodsOverlap,
} from './leave-days';

const fullDays = (start: string, end = start): LeavePeriod => ({
  startDate: dateFromKey(start),
  endDate: dateFromKey(end),
  isHalfDay: false,
  halfDaySession: null,
});
const half = (day: string, halfDaySession: HalfDaySession | null): LeavePeriod => ({
  ...fullDays(day),
  isHalfDay: true,
  halfDaySession,
});

describe('leave days', () => {
  it('lists every date, also over the end of a month and a leap day', () => {
    expect(dateKeysBetween(dateFromKey('2028-02-28'), dateFromKey('2028-03-01'))).toEqual([
      '2028-02-28',
      '2028-02-29',
      '2028-03-01',
    ]);
  });

  it('counts leave over New Year in the year of each day', () => {
    const days = daysPerYear(['2026-12-30', '2026-12-31', '2027-01-01'], 1);
    expect([...days]).toEqual([
      [2026, 2],
      [2027, 1],
    ]);
  });

  it('counts a half day as 0.5', () => {
    expect(dayShare({ isHalfDay: true })).toBe(0.5);
    expect([...daysPerYear(['2027-01-04'], 0.5)]).toEqual([[2027, 0.5]]);
  });

  it('only lets the two different halves of a day stand next to each other', () => {
    const first = half('2027-01-04', HalfDaySession.FIRST_HALF);
    const second = half('2027-01-04', HalfDaySession.SECOND_HALF);
    expect(periodsOverlap(first, second)).toBe(false);
    expect(periodsOverlap(first, first)).toBe(true);
    expect(periodsOverlap(first, half('2027-01-04', null))).toBe(true);
    expect(periodsOverlap(first, fullDays('2027-01-02', '2027-01-06'))).toBe(true);
    expect(periodsOverlap(fullDays('2027-01-02', '2027-01-04'), second)).toBe(true);
    expect(periodsOverlap(fullDays('2027-01-02', '2027-01-03'), first)).toBe(false);
  });
});
