/**
 * Versioned default India holiday calendar.
 *
 * This is a read-only, code-shipped default. It is never mutated by company
 * holiday configuration, so changing company holidays cannot alter the
 * default Indian calendar. Bump INDIA_CALENDAR_VERSION when this data changes;
 * the version is stored on every new payroll snapshot for auditability.
 *
 * Source notes (verification basis, not an auto-synced feed):
 * - NATIONAL_GAZETTED: India DoPT/GoI national gazetted-holiday list pattern
 *   (Republic Day, Independence Day, Gandhi Jayanti + major gazetted festivals).
 * - STATE_PUBLIC: common State Government public-holiday observances (state
 *   foundation/formation/day lists). These vary by yearly state notification.
 * - RESTRICTED_OPTIONAL: common restricted/optional (RH) observances. These are
 *   NOT auto-counted as working-day exclusions unless the company explicitly
 *   enables them via observedHolidayDates.
 *
 * Lunar/Islamic movable dates are marked tentative:true and MUST be confirmed
 * or corrected by Admin (disabledHolidayDates / company holiday override) when
 * the official notification differs.
 */
export const INDIA_CALENDAR_VERSION = 'IN-2027.2';

export type HolidayKind = 'NATIONAL_GAZETTED' | 'STATE_PUBLIC' | 'RESTRICTED_OPTIONAL';

export interface IndiaHolidayDefinition {
  name: string;
  /** ISO date (YYYY-MM-DD), date-only (no time). */
  date: string;
  kind: HolidayKind;
  /** STATE_PUBLIC entries only. */
  stateCode?: string;
  /** True for lunar/Islamic/movable dates that need official confirmation. */
  tentative?: boolean;
  /** Default company observance when no explicit selection is stored. */
  defaultObserved: boolean;
  /** Human-readable source basis for admin review. */
  sourceNote: string;
}

export interface IndianState {
  code: string;
  name: string;
}

/** 'IN' means national holidays only (no state-specific additions). */
export const INDIAN_STATES: IndianState[] = [
  { code: 'IN', name: 'All India (national only)' },
  { code: 'AP', name: 'Andhra Pradesh' },
  { code: 'AR', name: 'Arunachal Pradesh' },
  { code: 'AS', name: 'Assam' },
  { code: 'BR', name: 'Bihar' },
  { code: 'CG', name: 'Chhattisgarh' },
  { code: 'GA', name: 'Goa' },
  { code: 'GJ', name: 'Gujarat' },
  { code: 'HR', name: 'Haryana' },
  { code: 'HP', name: 'Himachal Pradesh' },
  { code: 'JH', name: 'Jharkhand' },
  { code: 'KA', name: 'Karnataka' },
  { code: 'KL', name: 'Kerala' },
  { code: 'MP', name: 'Madhya Pradesh' },
  { code: 'MH', name: 'Maharashtra' },
  { code: 'MN', name: 'Manipur' },
  { code: 'ML', name: 'Meghalaya' },
  { code: 'MZ', name: 'Mizoram' },
  { code: 'NL', name: 'Nagaland' },
  { code: 'OD', name: 'Odisha' },
  { code: 'PB', name: 'Punjab' },
  { code: 'RJ', name: 'Rajasthan' },
  { code: 'SK', name: 'Sikkim' },
  { code: 'TN', name: 'Tamil Nadu' },
  { code: 'TS', name: 'Telangana' },
  { code: 'TR', name: 'Tripura' },
  { code: 'UP', name: 'Uttar Pradesh' },
  { code: 'UK', name: 'Uttarakhand' },
  { code: 'WB', name: 'West Bengal' },
];

export const WEEKDAYS = [
  { code: 'SUN', label: 'Sunday', index: 0 },
  { code: 'MON', label: 'Monday', index: 1 },
  { code: 'TUE', label: 'Tuesday', index: 2 },
  { code: 'WED', label: 'Wednesday', index: 3 },
  { code: 'THU', label: 'Thursday', index: 4 },
  { code: 'FRI', label: 'Friday', index: 5 },
  { code: 'SAT', label: 'Saturday', index: 6 },
] as const;

export type WeekdayCode = (typeof WEEKDAYS)[number]['code'];

const pad = (n: number) => String(n).padStart(2, '0');

const FIXED_NATIONAL: Array<{
  month: number;
  day: number;
  name: string;
  kind: HolidayKind;
  defaultObserved: boolean;
  sourceNote: string;
}> = [
  {
    month: 1,
    day: 26,
    name: 'Republic Day',
    kind: 'NATIONAL_GAZETTED',
    defaultObserved: true,
    sourceNote: 'DoPT/GoI national gazetted holiday (fixed date).',
  },
  {
    month: 8,
    day: 15,
    name: 'Independence Day',
    kind: 'NATIONAL_GAZETTED',
    defaultObserved: true,
    sourceNote: 'DoPT/GoI national gazetted holiday (fixed date).',
  },
  {
    month: 10,
    day: 2,
    name: 'Gandhi Jayanti',
    kind: 'NATIONAL_GAZETTED',
    defaultObserved: true,
    sourceNote: 'DoPT/GoI national gazetted holiday (fixed date).',
  },
];

/** Movable national holidays. Lunar/Islamic dates are tentative until confirmed. */
const GAZETTED_BY_YEAR: Record<
  number,
  Array<{ date: string; name: string; tentative?: boolean; defaultObserved?: boolean }>
> = {
  2025: [
    { date: '2025-02-26', name: 'Maha Shivratri', tentative: true },
    { date: '2025-03-14', name: 'Holi', tentative: true },
    { date: '2025-03-31', name: 'Id-ul-Fitr', tentative: true },
    { date: '2025-04-10', name: 'Mahavir Jayanti', tentative: true },
    { date: '2025-04-18', name: 'Good Friday', tentative: false },
    { date: '2025-05-12', name: 'Buddha Purnima', tentative: true },
    { date: '2025-06-07', name: 'Id-ul-Zuha (Bakrid)', tentative: true },
    { date: '2025-07-06', name: 'Muharram', tentative: true },
    { date: '2025-08-16', name: 'Janmashtami', tentative: true },
    { date: '2025-09-05', name: 'Milad-un-Nabi', tentative: true },
    { date: '2025-10-01', name: 'Dussehra', tentative: true },
    { date: '2025-10-20', name: 'Diwali', tentative: true },
    { date: '2025-11-05', name: "Guru Nanak's Birthday", tentative: true },
    { date: '2025-12-25', name: 'Christmas Day', tentative: false },
  ],
  2026: [
    { date: '2026-03-04', name: 'Holi', tentative: true },
    { date: '2026-03-21', name: 'Id-ul-Fitr', tentative: true },
    { date: '2026-03-26', name: 'Ram Navami', tentative: true },
    { date: '2026-03-31', name: 'Mahavir Jayanti', tentative: true },
    { date: '2026-04-03', name: 'Good Friday', tentative: false },
    { date: '2026-05-01', name: 'Buddha Purnima', tentative: true },
    { date: '2026-05-27', name: 'Id-ul-Zuha (Bakrid)', tentative: true },
    { date: '2026-06-26', name: 'Muharram', tentative: true },
    { date: '2026-08-26', name: 'Milad-un-Nabi', tentative: true },
    { date: '2026-09-04', name: 'Janmashtami', tentative: true },
    { date: '2026-10-20', name: 'Dussehra', tentative: true },
    { date: '2026-11-08', name: 'Diwali', tentative: true },
    { date: '2026-11-24', name: "Guru Nanak's Birthday", tentative: true },
    { date: '2026-12-25', name: 'Christmas Day', tentative: false },
  ],
  2027: [
    { date: '2027-03-10', name: 'Id-ul-Fitr', tentative: true },
    { date: '2027-03-23', name: 'Holi (Dhulivandan)', tentative: true },
    { date: '2027-03-26', name: 'Good Friday', tentative: false },
    { date: '2027-04-15', name: 'Ram Navami', tentative: true },
    { date: '2027-04-19', name: 'Mahavir Jayanti', tentative: true },
    { date: '2027-05-17', name: 'Id-ul-Zuha (Bakrid)', tentative: true },
    { date: '2027-05-20', name: 'Buddha Purnima', tentative: true },
    { date: '2027-08-15', name: 'Id-e-Milad', tentative: true },
    { date: '2027-08-25', name: 'Janmashtami', tentative: true },
    { date: '2027-10-09', name: 'Dussehra', tentative: true },
    { date: '2027-10-29', name: 'Diwali', tentative: true },
    { date: '2027-11-14', name: "Guru Nanak's Birthday", tentative: true },
    { date: '2027-12-25', name: 'Christmas Day', tentative: false },
  ],
};

/** Fixed-date state/regional public holidays (selected state only). */
const STATE_FIXED: Array<{
  stateCode: string;
  month: number;
  day: number;
  name: string;
  kind: HolidayKind;
  defaultObserved: boolean;
  tentative?: boolean;
  sourceNote: string;
}> = [
  { stateCode: 'MH', month: 5, day: 1, name: 'Maharashtra Day', kind: 'STATE_PUBLIC', defaultObserved: true, sourceNote: 'Maharashtra state public holiday (state formation day).' },
  { stateCode: 'MH', month: 2, day: 19, name: 'Chhatrapati Shivaji Maharaj Jayanti', kind: 'STATE_PUBLIC', defaultObserved: true, sourceNote: 'Maharashtra 2027 provisional holiday reference; confirm against official notification.' },
  { stateCode: 'MH', month: 4, day: 7, name: 'Gudi Padwa', kind: 'STATE_PUBLIC', defaultObserved: true, sourceNote: 'Maharashtra 2027 provisional holiday reference; confirm against official notification.' },
  { stateCode: 'MH', month: 4, day: 14, name: 'Dr. Babasaheb Ambedkar Jayanti', kind: 'STATE_PUBLIC', defaultObserved: true, sourceNote: 'Maharashtra 2027 provisional holiday reference; confirm against official notification.' },
  { stateCode: 'MH', month: 9, day: 4, name: 'Ganesh Chaturthi', kind: 'STATE_PUBLIC', defaultObserved: true, tentative: true, sourceNote: 'Maharashtra 2027 provisional holiday reference; confirm against official notification.' },
  { stateCode: 'MH', month: 9, day: 14,name: 'Anant Chaturdashi',kind: 'STATE_PUBLIC', defaultObserved: true, tentative: true, sourceNote: 'Maharashtra 2027 provisional holiday reference; confirm against official notification.',},
  { stateCode: 'GJ', month: 5, day: 1, name: 'Gujarat Day', kind: 'STATE_PUBLIC', defaultObserved: true, sourceNote: 'Gujarat state public holiday (state formation day).' },
  { stateCode: 'KA', month: 11, day: 1, name: 'Kannada Rajyotsava', kind: 'STATE_PUBLIC', defaultObserved: true, sourceNote: 'Karnataka state public holiday (Rajyotsava).' },
  { stateCode: 'TS', month: 6, day: 2, name: 'Telangana Formation Day', kind: 'STATE_PUBLIC', defaultObserved: true, sourceNote: 'Telangana state public holiday.' },
  { stateCode: 'AP', month: 11, day: 1, name: 'Andhra Pradesh Formation Day', kind: 'STATE_PUBLIC', defaultObserved: true, sourceNote: 'Andhra Pradesh state public holiday.' },
  { stateCode: 'MP', month: 11, day: 1, name: 'Madhya Pradesh Foundation Day', kind: 'STATE_PUBLIC', defaultObserved: true, sourceNote: 'Madhya Pradesh state public holiday.' },
  { stateCode: 'CG', month: 11, day: 1, name: 'Chhattisgarh Foundation Day', kind: 'STATE_PUBLIC', defaultObserved: true, sourceNote: 'Chhattisgarh state public holiday.' },
  { stateCode: 'RJ', month: 10, day: 30, name: 'Rajasthan Foundation Day', kind: 'STATE_PUBLIC', defaultObserved: false, sourceNote: 'Rajasthan state observance; confirm with yearly state notification.' },
  { stateCode: 'BR', month: 3, day: 22, name: 'Bihar Diwas', kind: 'STATE_PUBLIC', defaultObserved: true, sourceNote: 'Bihar state public holiday.' },
  { stateCode: 'OD', month: 4, day: 1, name: 'Utkal Divas', kind: 'STATE_PUBLIC', defaultObserved: true, sourceNote: 'Odisha state public holiday.' },
  { stateCode: 'AS', month: 12, day: 2, name: 'Assam Foundation Day', kind: 'STATE_PUBLIC', defaultObserved: false, sourceNote: 'Assam observance; confirm with yearly state notification.' },
  { stateCode: 'HR', month: 11, day: 1, name: 'Haryana Foundation Day', kind: 'STATE_PUBLIC', defaultObserved: false, sourceNote: 'Haryana observance; confirm with yearly state notification.' },
  { stateCode: 'PB', month: 4, day: 14, name: 'Vaisakhi', kind: 'STATE_PUBLIC', defaultObserved: true, tentative: true, sourceNote: 'Punjab regional public holiday (date can vary by notification).' },
  { stateCode: 'TN', month: 4, day: 14, name: 'Tamil New Year / Puthandu', kind: 'STATE_PUBLIC', defaultObserved: true, sourceNote: 'Tamil Nadu state public holiday.' },
  { stateCode: 'JH', month: 11, day: 15, name: 'Jharkhand Foundation Day', kind: 'STATE_PUBLIC', defaultObserved: true, sourceNote: 'Jharkhand state public holiday.' },
  { stateCode: 'UK', month: 11, day: 9, name: 'Uttarakhand Foundation Day', kind: 'STATE_PUBLIC', defaultObserved: true, sourceNote: 'Uttarakhand state public holiday.' },
  { stateCode: 'HP', month: 4, day: 15, name: 'Himachal Pradesh Foundation Day', kind: 'STATE_PUBLIC', defaultObserved: true, sourceNote: 'Himachal Pradesh state public holiday.' },
  { stateCode: 'MN', month: 1, day: 21, name: 'Manipur Statehood Day', kind: 'STATE_PUBLIC', defaultObserved: false, sourceNote: 'Manipur observance; confirm with yearly state notification.' },
  { stateCode: 'NL', month: 12, day: 1, name: 'Nagaland Statehood Day', kind: 'STATE_PUBLIC', defaultObserved: false, sourceNote: 'Nagaland observance; confirm with yearly state notification.' },
  { stateCode: 'MZ', month: 2, day: 20, name: 'Mizoram Statehood Day', kind: 'STATE_PUBLIC', defaultObserved: false, sourceNote: 'Mizoram observance; confirm with yearly state notification.' },
  { stateCode: 'AR', month: 2, day: 20, name: 'Arunachal Pradesh Statehood Day', kind: 'STATE_PUBLIC', defaultObserved: false, sourceNote: 'Arunachal Pradesh observance; confirm with yearly state notification.' },
  { stateCode: 'SK', month: 5, day: 16, name: 'Sikkim Statehood Day', kind: 'STATE_PUBLIC', defaultObserved: true, sourceNote: 'Sikkim state public holiday.' },
  { stateCode: 'TR', month: 1, day: 21, name: 'Tripura Foundation Day', kind: 'STATE_PUBLIC', defaultObserved: false, sourceNote: 'Tripura observance; confirm with yearly state notification.' },
  { stateCode: 'ML', month: 1, day: 21, name: 'Meghalaya Foundation Day', kind: 'STATE_PUBLIC', defaultObserved: false, sourceNote: 'Meghalaya observance; confirm with yearly state notification.' },
  { stateCode: 'GA', month: 5, day: 30, name: 'Goa Statehood Day', kind: 'STATE_PUBLIC', defaultObserved: true, sourceNote: 'Goa state public holiday (statehood day).' },
];

/**
 * Restricted / optional holidays (RH). NEVER auto-excluded from working days
 * unless the company explicitly enables them (observedHolidayDates). They are
 * exposed for admin selection only.
 */
const RESTRICTED_BY_YEAR: Record<number, Array<{ date: string; name: string; tentative?: boolean }>> = {
  2025: [
    { date: '2025-01-14', name: 'Makar Sankranti / Pongal', tentative: true },
    { date: '2025-03-13', name: 'Holika Dahan', tentative: true },
    { date: '2025-04-06', name: 'Ram Navami', tentative: true },
    { date: '2025-08-09', name: 'Raksha Bandhan', tentative: true },
    { date: '2025-08-27', name: 'Ganesh Chaturthi', tentative: true },
    { date: '2025-10-02', name: 'Dussehra (Maha Navami, some states)', tentative: true },
    { date: '2025-10-21', name: 'Govardhan Puja', tentative: true },
    { date: '2025-10-22', name: 'Bhai Dooj', tentative: true },
    { date: '2025-10-28', name: 'Chhath Puja', tentative: true },
    { date: '2025-12-24', name: 'Christmas Eve', tentative: false },
  ],
  2026: [
    { date: '2026-01-14', name: 'Makar Sankranti / Pongal', tentative: true },
    { date: '2026-03-03', name: 'Holika Dahan', tentative: true },
    { date: '2026-08-28', name: 'Raksha Bandhan', tentative: true },
    { date: '2026-09-14', name: 'Ganesh Chaturthi', tentative: true },
    { date: '2026-11-09', name: 'Govardhan Puja', tentative: true },
    { date: '2026-11-11', name: 'Bhai Dooj', tentative: true },
    { date: '2026-11-15', name: 'Chhath Puja', tentative: true },
    { date: '2026-12-24', name: 'Christmas Eve', tentative: false },
  ],
  2027: [
    { date: '2027-01-14', name: 'Makar Sankranti / Pongal', tentative: true },
    { date: '2027-03-21', name: 'Holika Dahan', tentative: true },
    { date: '2027-08-17', name: 'Raksha Bandhan', tentative: true },
    { date: '2027-10-30', name: 'Govardhan Puja', tentative: true },
    { date: '2027-10-31', name: 'Bhai Dooj', tentative: true },
    { date: '2027-11-04', name: 'Chhath Puja', tentative: true },
    { date: '2027-12-24', name: 'Christmas Eve', tentative: false },
  ],
};

export const holidayKey = (date: string, name: string, stateCode?: string | null) =>
  `${date}|${name}|${stateCode ?? 'IN'}`;

/**
 * Returns default India holidays applicable to a year/state.
 * Includes NATIONAL_GAZETTED, STATE_PUBLIC (for selected state), and
 * RESTRICTED_OPTIONAL (national-level). RESTRICTED_OPTIONAL are never
 * auto-observed by default (defaultObserved=false) unless explicitly enabled.
 *
 * Deduplication is by date+name+scope key for identity, but working-day
 * exclusion is decided by date (see HolidaysService). A STATE_PUBLIC entry
 * does not override a NATIONAL_GAZETTED entry on the same date; both are kept
 * for visibility but only one date is excluded.
 */
export function getIndiaHolidays(
  year: number,
  stateCode = 'IN',
): IndiaHolidayDefinition[] {
  const out: IndiaHolidayDefinition[] = [];
  const seen = new Set<string>();

  const add = (holiday: IndiaHolidayDefinition) => {
    const key = holidayKey(holiday.date, holiday.name, holiday.stateCode ?? null);
    if (seen.has(key)) return;
    seen.add(key);
    out.push(holiday);
  };

  for (const fixed of FIXED_NATIONAL) {
    add({
      name: fixed.name,
      date: `${year}-${pad(fixed.month)}-${pad(fixed.day)}`,
      kind: fixed.kind,
      defaultObserved: fixed.defaultObserved,
      tentative: false,
      sourceNote: fixed.sourceNote,
    });
  }
  for (const holiday of GAZETTED_BY_YEAR[year] ?? []) {
    add({
      name: holiday.name,
      date: holiday.date,
      kind: 'NATIONAL_GAZETTED',
      defaultObserved: holiday.defaultObserved ?? true,
      tentative: holiday.tentative ?? true,
      sourceNote:
        'DoPT/GoI national gazetted holiday list (movable date). Confirm against official yearly notification; lunar/Islamic dates may shift.',
    });
  }
  for (const holiday of RESTRICTED_BY_YEAR[year] ?? []) {
    add({
      name: holiday.name,
      date: holiday.date,
      kind: 'RESTRICTED_OPTIONAL',
      defaultObserved: false,
      tentative: holiday.tentative ?? true,
      sourceNote:
        'Restricted/optional holiday (RH). Not a mandatory company holiday; company may opt in explicitly.',
    });
  }
  if (stateCode !== 'IN') {
    for (const state of STATE_FIXED.filter((s) => s.stateCode === stateCode)) {
      add({
        name: state.name,
        date: `${year}-${pad(state.month)}-${pad(state.day)}`,
        kind: state.kind,
        stateCode: state.stateCode,
        defaultObserved: state.defaultObserved,
        tentative: state.tentative ?? false,
        sourceNote: state.sourceNote,
      });
    }
  }

  return out.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
}
