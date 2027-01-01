import { SalaryType } from '@prisma/client';

export interface SalaryCalculationInput {
  salaryType: SalaryType;
  monthlySalary: number;
  dailyRate: number;
  /** Working days of the whole month; the daily rate is based on them. */
  workingDays: number;
  /** Working days this salary applies to; fewer after joining, leaving or a raise mid-month. */
  employedDays?: number;
  presentDays: number;
  absentDays: number;
  halfAbsentDays?: number;
  unpaidLeaveDays: number;
}

export interface SalaryCalculation {
  /** Salary for the employed days before deductions. */
  grossSalary: number;
  absenceDeduction: number;
  unpaidLeaveDeduction: number;
  deductionAmount: number;
  netPayable: number;
  perDaySalary: number;
}

/** Consistent 2-decimal rounding for every payroll money value. */
export const roundMoney = (value: number): number => Number(value.toFixed(2));

export function calculateSalary(input: SalaryCalculationInput): SalaryCalculation {
  if (input.salaryType === SalaryType.DAILY_WAGE) {
    const netPayable = Math.max(0, roundMoney(input.dailyRate * input.presentDays));
    return {
      grossSalary: netPayable,
      absenceDeduction: 0,
      unpaidLeaveDeduction: 0,
      deductionAmount: 0,
      netPayable,
      perDaySalary: input.dailyRate,
    };
  }

  // Monthly working days are the denominator. No calendar-day proration.
  // Keep full precision internally and round only final money values, so a
  // half day of 30,000 / 26 is 576.92 and two full days are 2,307.70.
  const exactPerDay = input.monthlySalary / input.workingDays;
  const perDaySalary = roundMoney(exactPerDay);
  const halfDaySalary = roundMoney(exactPerDay * 0.5);
  const costOf = (fullDays: number, halfDays: number) =>
    fullDays * perDaySalary + halfDays * halfDaySalary;

  const employedDays = input.employedDays ?? input.workingDays;
  const grossSalary =
    employedDays >= input.workingDays
      ? input.monthlySalary
      : roundMoney(exactPerDay * employedDays);

  const halfAbsentDays = input.halfAbsentDays ?? 0;
  const fullUnpaidDays = Math.floor(input.unpaidLeaveDays);
  const halfUnpaidDays = (input.unpaidLeaveDays - fullUnpaidDays) * 2;
  const unpaid = costOf(fullUnpaidDays, halfUnpaidDays);
  const lostDays = input.absentDays + halfAbsentDays * 0.5 + input.unpaidLeaveDays;
  // Rounded daily rates do not add up to the salary, so a month without any paid day
  // must not leave a few paise, and never less than nothing.
  const deductionAmount =
    lostDays >= employedDays
      ? grossSalary
      : Math.min(grossSalary, roundMoney(costOf(input.absentDays, halfAbsentDays) + unpaid));
  const unpaidLeaveDeduction = Math.min(deductionAmount, roundMoney(unpaid));
  return {
    grossSalary,
    absenceDeduction: roundMoney(deductionAmount - unpaidLeaveDeduction),
    unpaidLeaveDeduction,
    deductionAmount,
    netPayable: roundMoney(grossSalary - deductionAmount),
    perDaySalary,
  };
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

