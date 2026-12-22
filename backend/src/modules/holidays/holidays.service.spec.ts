import { HolidaysService } from './holidays.service';
import { INDIA_CALENDAR_VERSION } from './india-holiday-calendar';
import { PrismaService } from '../../prisma/prisma.service';

describe('HolidaysService — monthly working days', () => {
  let prisma: {
    holidayConfig: { findUnique: jest.Mock };
    companyHoliday: { findMany: jest.Mock };
    auditLog: { create: jest.Mock };
  };
  let service: HolidaysService;

  const utc = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

  beforeEach(() => {
    prisma = {
      holidayConfig: { findUnique: jest.fn().mockResolvedValue(null) },
      companyHoliday: { findMany: jest.fn().mockResolvedValue([]) },
      auditLog: { create: jest.fn() },
    };
    service = new HolidaysService(prisma as unknown as PrismaService);
  });

  it('excludes 4 Sundays and 2 holidays from a 30-day month (24 working days)', async () => {
    prisma.companyHoliday.findMany.mockResolvedValue([
      {
        id: 'h1',
        name: 'Company Day',
        date: utc('2026-09-11'),
        stateCode: null,
        isActive: true,
      },
    ]);

    const result = await service.getMonthWorkingDays(2026, 9);
    // September 2026: 30 days, Sundays 6/13/20/27, Janmashtami 4 Sep (national gazetted, observed),
    // company holiday 11 Sep -> 30 - 4 - 2 = 24.
    expect(result.breakdown.calendarDays).toBe(30);
    expect(result.breakdown.weeklyOffCount).toBe(4);
    expect(result.breakdown.indiaHolidayCount).toBe(1); // Janmashtami (04-09-2026)
    expect(result.breakdown.companyHolidayCount).toBe(1);
    expect(result.workingDays).toBe(24);
    expect(result.holidayCalendarVersion).toBe(INDIA_CALENDAR_VERSION);
    // API-safe array, not a Set (JSON serialization would otherwise emit {}).
    expect(Array.isArray(result.nonWorkingDates)).toBe(true);
    expect(result.nonWorkingDates).toContain('2026-09-04');
    expect(result.nonWorkingDates).toContain('2026-09-11');
    expect(Number((30000 / result.workingDays).toFixed(2))).toBe(1250);
  });

  it('does not double-count a company holiday overlapping an India holiday (25 working days)', async () => {
    prisma.companyHoliday.findMany.mockResolvedValue([
      {
        id: 'h2',
        name: 'Local Janmashtami',
        date: utc('2026-09-04'),
        stateCode: null,
        isActive: true,
      },
    ]);

    const result = await service.getMonthWorkingDays(2026, 9);
    expect(result.breakdown.duplicateCount).toBe(1);
    // 30 - (4 Sundays + 1 shared holiday date) = 25, not 24.
    expect(result.workingDays).toBe(25);
  });

  it('does not auto-apply restricted/optional holidays unless company observes them', async () => {
    // Jan 2026 has Makar Sankranti/Pongal as RESTRICTED_OPTIONAL (defaultObserved false).
    const result = await service.getMonthWorkingDays(2026, 1);
    const restricted = (result.indiaHolidaysAll ?? []).filter((h: any) => h.kind === 'RESTRICTED_OPTIONAL');
    expect(restricted.length).toBeGreaterThan(0);
    expect(restricted.every((h: any) => h.observed === false)).toBe(true);
    // No restricted date should reduce working days unless selected.
    expect(result.breakdown.excludedDates).not.toContain('2026-01-14');
  });

  it('applies a restricted/optional holiday only when explicitly selected', async () => {
    prisma.holidayConfig.findUnique.mockResolvedValue({
      id: 'default',
      stateCode: 'IN',
      weeklyOffs: ['SUN'],
      indiaCalendarVersion: 'IN-2026.2',
      observedHolidayDates: ['2026-01-14'],
      disabledHolidayDates: [],
    });
    const result = await service.getMonthWorkingDays(2026, 1);
    expect(result.breakdown.excludedDates).toContain('2026-01-14');
  });

  it('allows admin to disable a tentative/wrong default holiday (correction mechanism)', async () => {
    prisma.holidayConfig.findUnique.mockResolvedValue({
      id: 'default',
      stateCode: 'IN',
      weeklyOffs: ['SUN'],
      indiaCalendarVersion: 'IN-2026.2',
      observedHolidayDates: [],
      disabledHolidayDates: ['2026-09-04'], // disable tentative/default Janmashtami
    });
    const result = await service.getMonthWorkingDays(2026, 9);
    expect(result.breakdown.indiaHolidays.map((h) => h.name)).not.toContain('Janmashtami');
    // 30 calendar days - 4 Sundays = 26 working days when Janmashtami is disabled.
    expect(result.workingDays).toBe(26);
  });

  it('honours configurable weekly offs (Saturdays and Sundays)', async () => {
    prisma.holidayConfig.findUnique.mockResolvedValue({
      id: 'default',
      stateCode: 'MH',
      weeklyOffs: ['SAT', 'SUN'],
      indiaCalendarVersion: 'IN-2026.2',
      observedHolidayDates: [],
      disabledHolidayDates: [],
    });
    prisma.companyHoliday.findMany.mockResolvedValue([
      {
        id: 'h3',
        name: 'Company Day',
        date: utc('2026-09-11'),
        stateCode: null,
        isActive: true,
      },
    ]);

    const result = await service.getMonthWorkingDays(2026, 9);
    expect(result.breakdown.weeklyOffCount).toBe(8);
    expect(result.breakdown.stateCode).toBe('MH');
    expect(result.workingDays).toBe(19);
  });

  it('applies state-specific holidays only for the selected state', async () => {
    prisma.holidayConfig.findUnique.mockResolvedValue({
      id: 'default',
      stateCode: 'KA',
      weeklyOffs: ['SUN'],
      indiaCalendarVersion: 'IN-2026.2',
      observedHolidayDates: [],
      disabledHolidayDates: [],
    });

    const november = await service.getMonthWorkingDays(2026, 11);
    expect(november.breakdown.indiaHolidays.map((h) => h.name)).toContain('Kannada Rajyotsava');
    expect(november.breakdown.indiaHolidays.map((h) => h.name)).toContain('Diwali');
  });

  it('lets ADMIN/HR opt into a non-default STATE_PUBLIC holiday via observedHolidayDates', async () => {
    const baseConfig = {
      id: 'default',
      stateCode: 'RJ',
      weeklyOffs: ['SUN'],
      indiaCalendarVersion: 'IN-2026.2',
      observedHolidayDates: [] as string[],
      disabledHolidayDates: [] as string[],
    };
    prisma.holidayConfig.findUnique.mockResolvedValue(baseConfig);

    const before = await service.getMonthWorkingDays(2026, 10);
    // Oct 2026: 31 days, 4 Sundays, Gandhi Jayanti (2 Oct) + Dussehra (20 Oct).
    // Rajasthan Foundation Day (30 Oct) is STATE_PUBLIC with defaultObserved=false.
    expect(before.workingDays).toBe(25);
    expect(before.breakdown.excludedDates).not.toContain('2026-10-30');

    prisma.holidayConfig.findUnique.mockResolvedValue({
      ...baseConfig,
      observedHolidayDates: ['2026-10-30'],
    });
    const after = await service.getMonthWorkingDays(2026, 10);
    expect(after.workingDays).toBe(24);
    expect(after.breakdown.excludedDates).toContain('2026-10-30');
    expect(after.breakdown.indiaHolidays.map((h) => h.name)).toContain(
      'Rajasthan Foundation Day',
    );
    // National mandatory holidays remain observed when optional/state dates are selected.
    expect(after.breakdown.excludedDates).toEqual(
      expect.arrayContaining(['2026-10-02', '2026-10-20', '2026-10-30']),
    );
    expect(after.holidayCalendarVersion).toBe(INDIA_CALENDAR_VERSION);
  });

  it('gives disabledHolidayDates precedence over state opt-in and restores the working day', async () => {
    const baseConfig = {
      id: 'default',
      stateCode: 'RJ',
      weeklyOffs: ['SUN'],
      indiaCalendarVersion: 'IN-2026.2',
      observedHolidayDates: ['2026-10-30'],
      disabledHolidayDates: [] as string[],
    };
    prisma.holidayConfig.findUnique.mockResolvedValue(baseConfig);

    const optedIn = await service.getMonthWorkingDays(2026, 10);
    expect(optedIn.workingDays).toBe(24);
    expect(optedIn.breakdown.excludedDates).toContain('2026-10-30');

    prisma.holidayConfig.findUnique.mockResolvedValue({
      ...baseConfig,
      disabledHolidayDates: ['2026-10-30'],
    });
    const disabled = await service.getMonthWorkingDays(2026, 10);
    expect(disabled.workingDays).toBe(25);
    expect(disabled.breakdown.excludedDates).not.toContain('2026-10-30');
    expect(disabled.breakdown.indiaHolidays.map((h) => h.name)).not.toContain(
      'Rajasthan Foundation Day',
    );

    // Another active holiday on the same date still excludes it.
    prisma.companyHoliday.findMany.mockResolvedValue([
      {
        id: 'h-rj',
        name: 'Company Foundation Day',
        date: utc('2026-10-30'),
        stateCode: null,
        isActive: true,
      },
    ]);
    const overlap = await service.getMonthWorkingDays(2026, 10);
    expect(overlap.workingDays).toBe(24);
    expect(overlap.breakdown.excludedDates).toContain('2026-10-30');
    expect(overlap.breakdown.duplicateCount).toBe(0);
  });
});
