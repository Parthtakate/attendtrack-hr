import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ulid } from 'ulid';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import {
  getIndiaHolidays,
  INDIAN_STATES,
  INDIA_CALENDAR_VERSION,
  WEEKDAYS,
} from './india-holiday-calendar';
import {
  CreateCompanyHolidayDto,
  UpdateCompanyHolidayDto,
  UpdateHolidayConfigDto,
} from './dto/holidays.dto';

export interface MergedHoliday {
  date: string;
  name: string;
  source: 'INDIA' | 'STATE' | 'COMPANY' | 'RESTRICTED';
  kind: 'NATIONAL_GAZETTED' | 'STATE_PUBLIC' | 'RESTRICTED_OPTIONAL' | 'COMPANY';
  stateCode: string | null;
  tentative: boolean;
  observed: boolean;
  defaultObserved: boolean;
  disabledByAdmin: boolean;
  sourceNote?: string;
}

export interface WorkingDayBreakdown {
  year: number;
  month: number;
  stateCode: string;
  weeklyOffs: string[];
  indiaCalendarVersion: string;
  observedHolidayDates: string[];
  disabledHolidayDates: string[];
  calendarDays: number;
  weeklyOffCount: number;
  indiaHolidayCount: number;
  companyHolidayCount: number;
  duplicateCount: number;
  nonWorkingDayCount: number;
  workingDays: number;
  weeklyOffDates: string[];
  indiaHolidays: Array<{ date: string; name: string; kind: string; tentative: boolean }>;
  companyHolidays: Array<{ date: string; name: string; stateCode: string | null }>;
  excludedDates: string[];
}

const ISO_DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const isoDate = (d: Date): string => d.toISOString().slice(0, 10);
const normalizeDateOnly = (value: string): string => {
  const date = value.slice(0, 10);
  if (!ISO_DATE_ONLY.test(date)) {
    throw new BadRequestException('Date must be a YYYY-MM-DD date-only value');
  }
  // Validate real calendar date (rejects 2026-02-31 etc.) without timezone drift.
  const parsed = new Date(`${date}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || isoDate(parsed) !== date) {
    throw new BadRequestException('Date must be a valid calendar date (YYYY-MM-DD)');
  }
  return date;
};
const toUtcDate = (iso: string): Date => new Date(`${normalizeDateOnly(iso)}T00:00:00.000Z`);

@Injectable()
export class HolidaysService {
  private static readonly CONFIG_ID = 'default';

  constructor(private readonly prisma: PrismaService) {}

  async getConfig() {
    const config = await this.prisma.holidayConfig.findUnique({
      where: { id: HolidaysService.CONFIG_ID },
    });
    const stateCode = config?.stateCode ?? 'IN';
    const weeklyOffs = (config?.weeklyOffs?.length ? config.weeklyOffs : ['SUN']) as string[];
    const observedHolidayDates = ((config as any)?.observedHolidayDates ?? []) as string[];
    const disabledHolidayDates = ((config as any)?.disabledHolidayDates ?? []) as string[];
    return {
      stateCode,
      weeklyOffs,
      // Report the actual code calendar version in use; config row keeps last-saved value for audit.
      indiaCalendarVersion: INDIA_CALENDAR_VERSION,
      configuredCalendarVersion: config?.indiaCalendarVersion ?? INDIA_CALENDAR_VERSION,
      observedHolidayDates,
      disabledHolidayDates,
      states: INDIAN_STATES,
      weekdays: WEEKDAYS,
    };
  }

  async updateConfig(
    user: AuthUser,
    dto: UpdateHolidayConfigDto,
    ipAddress?: string,
  ) {
    if (dto.weeklyOffs.length === 0 || dto.weeklyOffs.length >= 7) {
      throw new BadRequestException('Select between 1 and 6 weekly off days');
    }
    const previous = await this.getConfig();
    const normalizedObserved = dto.observedHolidayDates
      ? [...new Set(dto.observedHolidayDates.map(normalizeDateOnly))].sort()
      : undefined;
    const normalizedDisabled = dto.disabledHolidayDates
      ? [...new Set(dto.disabledHolidayDates.map(normalizeDateOnly))].sort()
      : undefined;
    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.holidayConfig.upsert({
        where: { id: HolidaysService.CONFIG_ID },
        update: {
          stateCode: dto.stateCode,
          weeklyOffs: dto.weeklyOffs,
          indiaCalendarVersion: previous.indiaCalendarVersion,
          ...(normalizedObserved !== undefined ? { observedHolidayDates: normalizedObserved } : {}),
          ...(normalizedDisabled !== undefined ? { disabledHolidayDates: normalizedDisabled } : {}),
        } as any,
        create: {
          id: HolidaysService.CONFIG_ID,
          stateCode: dto.stateCode,
          weeklyOffs: dto.weeklyOffs,
          indiaCalendarVersion: INDIA_CALENDAR_VERSION,
          observedHolidayDates: normalizedObserved ?? [],
          disabledHolidayDates: normalizedDisabled ?? [],
        } as any,
      });
      await tx.auditLog.create({
        data: {
          id: ulid(),
          userId: user.userId,
          role: user.role,
          action: 'HOLIDAY_CONFIG_UPDATED',
          module: 'CONFIG',
          targetId: row.id,
          meta: {
            stateCode: row.stateCode,
            weeklyOffs: row.weeklyOffs,
            indiaCalendarVersion: row.indiaCalendarVersion,
            observedHolidayDates: (row as any).observedHolidayDates ?? [],
            disabledHolidayDates: (row as any).disabledHolidayDates ?? [],
            previous: {
              stateCode: previous.stateCode,
              weeklyOffs: previous.weeklyOffs,
              observedHolidayDates: previous.observedHolidayDates,
              disabledHolidayDates: previous.disabledHolidayDates,
            },
          },
          ipAddress,
        },
      });
      return row;
    });
    return this.getConfigFromRow(updated as any);
  }

  private getConfigFromRow(row: {
    stateCode: string;
    weeklyOffs: string[];
    indiaCalendarVersion: string;
    observedHolidayDates?: string[];
    disabledHolidayDates?: string[];
  }) {
    return {
      stateCode: row.stateCode,
      weeklyOffs: row.weeklyOffs,
      indiaCalendarVersion: row.indiaCalendarVersion,
      observedHolidayDates: row.observedHolidayDates ?? [],
      disabledHolidayDates: row.disabledHolidayDates ?? [],
      states: INDIAN_STATES,
      weekdays: WEEKDAYS,
    };
  }

  async getCompanyHolidays(activeOnly = false) {
    return this.prisma.companyHoliday.findMany({
      where: activeOnly ? { isActive: true } : undefined,
      orderBy: { date: 'asc' },
    });
  }

  async createCompanyHoliday(
    user: AuthUser,
    dto: CreateCompanyHolidayDto,
    ipAddress?: string,
  ) {
    const date = toUtcDate(dto.date);
    const name = dto.name.trim();
    const stateCode = dto.stateCode ?? null;
    const existing = await this.prisma.companyHoliday.findFirst({
      where: { date, isActive: true },
    });
    if (existing) {
      throw new BadRequestException('An active company holiday already exists for this date');
    }
    return this.prisma.$transaction(async (tx) => {
      const holiday = await tx.companyHoliday.create({
        data: {
          id: ulid(),
          name,
          date,
          stateCode,
          isActive: true,
          createdBy: user.userId,
        },
      });
      await tx.auditLog.create({
        data: {
          id: ulid(),
          userId: user.userId,
          role: user.role,
          action: 'COMPANY_HOLIDAY_CREATED',
          module: 'CONFIG',
          targetId: holiday.id,
          meta: {
            name: holiday.name,
            date: isoDate(holiday.date),
            stateCode: holiday.stateCode,
          },
          ipAddress,
        },
      });
      return holiday;
    });
  }

  async updateCompanyHoliday(
    user: AuthUser,
    id: string,
    dto: UpdateCompanyHolidayDto,
    ipAddress?: string,
  ) {
    const existing = await this.prisma.companyHoliday.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('Company holiday not found');
    }
    const nextName = dto.name !== undefined ? dto.name.trim() : existing.name;
    const nextDate = dto.date !== undefined ? toUtcDate(dto.date) : existing.date;
    const nextState = dto.stateCode !== undefined ? dto.stateCode ?? null : existing.stateCode;
    const nextActive = dto.isActive !== undefined ? dto.isActive : existing.isActive;
    if (nextActive) {
      const dup = await this.prisma.companyHoliday.findFirst({
        where: {
          id: { not: id },
          date: nextDate,
          isActive: true,
        },
      });
      if (dup) {
        throw new BadRequestException('An active company holiday already exists for this date');
      }
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      const holiday = await tx.companyHoliday.update({
        where: { id },
        data: {
          ...(dto.name !== undefined ? { name: nextName } : {}),
          ...(dto.date !== undefined ? { date: nextDate } : {}),
          ...(dto.stateCode !== undefined ? { stateCode: nextState } : {}),
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        },
      });
      await tx.auditLog.create({
        data: {
          id: ulid(),
          userId: user.userId,
          role: user.role,
          action: 'COMPANY_HOLIDAY_UPDATED',
          module: 'CONFIG',
          targetId: id,
          meta: {
            name: holiday.name,
            date: isoDate(holiday.date),
            stateCode: holiday.stateCode,
            isActive: holiday.isActive,
          },
          ipAddress,
        },
      });
      return holiday;
    });
    return updated;
  }

  /** Deactivation (soft removal) keeps the historical record intact. */
  async deactivateCompanyHoliday(user: AuthUser, id: string, ipAddress?: string) {
    return this.updateCompanyHoliday(user, id, { isActive: false }, ipAddress);
  }

  /**
   * India default holidays + applicable company holidays.
   * - Default India holidays are classified (NATIONAL_GAZETTED / STATE_PUBLIC / RESTRICTED_OPTIONAL).
   * - RESTRICTED_OPTIONAL are NOT auto-observed; they are excluded only when explicitly selected.
   * - Company holidays can be added independently and can override/disable a tentative default.
   * - Duplicates are deduped by DATE for working-day exclusion (one date = one non-working day).
   */
  async getCalendar(year: number, month: number) {
    const config = await this.getConfig();
    return this.buildCalendar(year, month, config);
  }

  private isObserved(
    h: { date: string; kind: string; defaultObserved: boolean },
    config: { observedHolidayDates: string[]; disabledHolidayDates: string[] },
  ): boolean {
    // Explicit admin disable always wins over defaults and opt-in selections.
    if (config.disabledHolidayDates.includes(h.date)) return false;
    if (h.kind === 'RESTRICTED_OPTIONAL') {
      // Restricted/optional holidays are opt-in only.
      return config.observedHolidayDates.includes(h.date);
    }
    if (h.kind === 'STATE_PUBLIC' && !h.defaultObserved) {
      // State public holidays that are not observed by default are opt-in via
      // observedHolidayDates, just like the UI's "Observe" action.
      return config.observedHolidayDates.includes(h.date);
    }
    // Mandatory national/default state holidays stay governed by their own
    // default. Selecting optional/restricted dates must never switch them off.
    return h.defaultObserved;
  }

  private async buildCalendar(
    year: number,
    month: number,
    config: {
      stateCode: string;
      weeklyOffs: string[];
      indiaCalendarVersion?: string;
      observedHolidayDates: string[];
      disabledHolidayDates: string[];
    },
  ) {
    const firstDay = new Date(Date.UTC(year, month - 1, 1));
    const lastDay = new Date(Date.UTC(year, month, 0));

    const india = getIndiaHolidays(year, config.stateCode)
      .filter((h) => {
        const d = toUtcDate(h.date);
        return d >= firstDay && d <= lastDay;
      })
      .map((h) => {
        const observed = this.isObserved(h, config);
        const disabledByAdmin = config.disabledHolidayDates.includes(h.date);
        return {
          date: h.date,
          name: h.name,
          source: (h.kind === 'STATE_PUBLIC'
            ? 'STATE'
            : h.kind === 'RESTRICTED_OPTIONAL'
              ? 'RESTRICTED'
              : 'INDIA') as MergedHoliday['source'],
          kind: h.kind as MergedHoliday['kind'],
          stateCode: h.stateCode ?? null,
          tentative: !!h.tentative,
          observed,
          defaultObserved: h.defaultObserved,
          disabledByAdmin,
          sourceNote: h.sourceNote,
        } satisfies MergedHoliday;
      });

    const companyRows = await this.prisma.companyHoliday.findMany({
      where: {
        isActive: true,
        date: { gte: firstDay, lte: lastDay },
        OR: [{ stateCode: null }, { stateCode: config.stateCode }],
      },
      orderBy: [{ date: 'asc' }, { name: 'asc' }],
    });
    // Dedupe company rows by date+name+state for identity (defensive; DB has no unique constraint).
    const seenCompany = new Set<string>();
    const company: MergedHoliday[] = [];
    for (const h of companyRows) {
      const date = isoDate(h.date);
      const ident = `${date}|${h.name}|${h.stateCode ?? 'ALL'}`;
      if (seenCompany.has(ident)) continue;
      seenCompany.add(ident);
      company.push({
        date,
        name: h.name,
        source: 'COMPANY',
        kind: 'COMPANY',
        stateCode: h.stateCode ?? null,
        tentative: false,
        observed: true,
        defaultObserved: true,
        disabledByAdmin: false,
      });
    }

    // Working-day exclusion dedupe is by DATE (a single date can only be excluded once).
    const byDate = new Map<string, MergedHoliday>();
    const duplicateDates: string[] = [];
    // Company holidays take precedence for the date's display identity (they are explicit admin intent).
    for (const holiday of [...company, ...india]) {
      if (byDate.has(holiday.date)) {
        duplicateDates.push(holiday.date);
        continue;
      }
      byDate.set(holiday.date, holiday);
    }

    return {
      year,
      month,
      stateCode: config.stateCode,
      indiaCalendarVersion: INDIA_CALENDAR_VERSION,
      weeklyOffs: config.weeklyOffs,
      observedHolidayDates: config.observedHolidayDates,
      disabledHolidayDates: config.disabledHolidayDates,
      holidays: [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name)),
      // Full list (including non-observed restricted/disabled) for admin review/selection.
      indiaHolidaysAll: india.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name)),
      companyHolidaysAll: company,
      duplicateDates: [...new Set(duplicateDates)].sort(),
      indiaCount: india.filter((h) => h.observed).length,
      companyCount: company.length,
    };
  }

  /**
   * Computes the actual number of payable working days for a month by
   * excluding configured weekly offs, observed India/state holidays, and active
   * company holidays. This count is the payroll salary denominator.
   *
   * Restricted/optional holidays and non-default STATE_PUBLIC holidays count
   * ONLY when explicitly selected via observedHolidayDates. disabledHolidayDates
   * always takes precedence. A date is excluded at most once (deduped by date).
   */
  /**
   * Weekly offs and the state have no start date. `used` keeps the ones that a finalized
   * payroll was made with, so that a later change does not reach back into that month.
   */
  async getMonthWorkingDays(
    year: number,
    month: number,
    used?: Pick<WorkingDayBreakdown, 'weeklyOffs' | 'stateCode'>,
  ) {
    const config = { ...(await this.getConfig()), ...used };
    const firstDay = new Date(Date.UTC(year, month - 1, 1));
    const lastDay = new Date(Date.UTC(year, month, 0));
    const calendarDays = lastDay.getUTCDate();

    const weeklyOffCodes = new Set<string>(config.weeklyOffs);
    const weeklyOffDates: string[] = [];
    for (let d = new Date(firstDay); d <= lastDay; d = new Date(d.getTime() + 86_400_000)) {
      const weekday = WEEKDAYS[d.getUTCDay()];
      if (weekday && weeklyOffCodes.has(weekday.code)) weeklyOffDates.push(isoDate(d));
    }

    const calendar = await this.buildCalendar(year, month, config);

    // Only OBSERVED default holidays (and all active company holidays) exclude a working day.
    const observedIndia = calendar.indiaHolidaysAll.filter((h) => h.observed);
    const observedCompany = calendar.companyHolidaysAll; // active only, already filtered

    // Date-level dedupe for exclusion.
    const excludedHolidayDates = new Set<string>([
      ...observedIndia.map((h) => h.date),
      ...observedCompany.map((h) => h.date),
    ]);
    // For breakdown identity, keep the merged/date-deduped representation.
    const indiaHolidays = observedIndia
      .filter((h) => excludedHolidayDates.has(h.date))
      .reduce<MergedHoliday[]>((acc, h) => {
        if (!acc.some((x) => x.date === h.date)) acc.push(h);
        return acc;
      }, [])
      .filter((h) => !observedCompany.some((c) => c.date === h.date))
      .map((h) => ({ date: h.date, name: h.name, kind: h.kind, tentative: h.tentative }));
    const companyHolidays = observedCompany
      .reduce<MergedHoliday[]>((acc, h) => {
        if (!acc.some((x) => x.date === h.date)) acc.push(h);
        return acc;
      }, [])
      .map((h) => ({ date: h.date, name: h.name, stateCode: h.stateCode }));

    // Count duplicates by date across observed holidays (incl. overlap company/india).
    const allObservedByDate = [...observedIndia, ...observedCompany].map((h) => h.date);
    const dupDates = allObservedByDate.filter((d, i) => allObservedByDate.indexOf(d) !== i);

    const nonWorking = new Set<string>([...weeklyOffDates, ...excludedHolidayDates]);

    const workingDays = Math.max(0, calendarDays - nonWorking.size);
    const breakdown: WorkingDayBreakdown = {
      year,
      month,
      stateCode: config.stateCode,
      weeklyOffs: config.weeklyOffs,
      indiaCalendarVersion: INDIA_CALENDAR_VERSION,
      observedHolidayDates: config.observedHolidayDates,
      disabledHolidayDates: config.disabledHolidayDates,
      calendarDays,
      weeklyOffCount: weeklyOffDates.length,
      indiaHolidayCount: indiaHolidays.length,
      companyHolidayCount: companyHolidays.length,
      duplicateCount: new Set(dupDates).size,
      nonWorkingDayCount: nonWorking.size,
      workingDays,
      weeklyOffDates,
      indiaHolidays,
      companyHolidays,
      excludedDates: [...nonWorking].sort(),
    };

    return {
      workingDays,
      breakdown,
      holidayCalendarVersion: INDIA_CALENDAR_VERSION,
      // JSON-serializable for API responses. Payroll converts this back to a Set
      // internally so calculation behavior is unchanged.
      nonWorkingDates: [...nonWorking].sort(),
      holidays: calendar.holidays,
      indiaHolidaysAll: calendar.indiaHolidaysAll,
    };
  }
}
