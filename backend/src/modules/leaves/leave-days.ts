import { HalfDaySession } from '@prisma/client';

const DAY_MS = 86_400_000;

export interface LeavePeriod {
  startDate: Date;
  endDate: Date;
  isHalfDay: boolean;
  halfDaySession: HalfDaySession | null;
}

/** YYYY-MM-DD of a date-only value. */
export const dateKey = (date: Date): string => date.toISOString().slice(0, 10);

export const dateFromKey = (key: string): Date => new Date(`${key}T00:00:00.000Z`);

/** Every date from start to end, both included. */
export function dateKeysBetween(start: Date, end: Date): string[] {
  const keys: string[] = [];
  for (let time = start.getTime(); time <= end.getTime(); time += DAY_MS) {
    keys.push(dateKey(new Date(time)));
  }
  return keys;
}

export const currentYearInIndia = (): number =>
  Number(
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric' }).format(
      new Date(),
    ),
  );

/** How much of each working day a leave takes. */
export const dayShare = (leave: { isHalfDay: boolean }): number =>
  leave.isHalfDay ? 0.5 : 1;

/** Leave is counted per calendar year, so leave over New Year uses two allowances. */
export function daysPerYear(countedDates: string[], share: number): Map<number, number> {
  const perYear = new Map<number, number>();
  for (const key of countedDates) {
    const year = Number(key.slice(0, 4));
    perYear.set(year, (perYear.get(year) ?? 0) + share);
  }
  return perYear;
}

/** The first and the second half of one day fit together; everything else overlaps. */
export function periodsOverlap(a: LeavePeriod, b: LeavePeriod): boolean {
  if (a.startDate > b.endDate || b.startDate > a.endDate) return false;
  const differentHalves =
    a.isHalfDay &&
    b.isHalfDay &&
    a.halfDaySession !== null &&
    b.halfDaySession !== null &&
    a.halfDaySession !== b.halfDaySession;
  return !differentHalves;
}
