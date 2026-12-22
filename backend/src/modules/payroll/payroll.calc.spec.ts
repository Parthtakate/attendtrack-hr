import { SalaryType } from '@prisma/client';
import { calculateSalary, calculateStatutoryBreakdown } from './payroll.service';

describe('calculateSalary — MONTHLY_FIXED (monthly working days)', () => {
  it('uses monthly working days as the denominator (30,000 / 26 = 1,153.85 per day)', () => {
    const result = calculateSalary({
      salaryType: SalaryType.MONTHLY_FIXED,
      monthlySalary: 30000,
      dailyRate: 0,
      workingDays: 26,
      presentDays: 24,
      absentDays: 0,
      halfAbsentDays: 0,
      unpaidLeaveDays: 0,
    });
    expect(result.perDaySalary).toBe(1153.85);
    expect(result.deductionAmount).toBe(0);
    expect(result.netPayable).toBe(30000);
  });

  it('deducts one full day, one half day, and two full days as in the business example', () => {
    const base = {
      salaryType: SalaryType.MONTHLY_FIXED,
      monthlySalary: 30000,
      dailyRate: 0,
      workingDays: 26,
      presentDays: 24,
      unpaidLeaveDays: 0,
    };

    const oneFullDay = calculateSalary({ ...base, absentDays: 1, halfAbsentDays: 0 });
    expect(oneFullDay.deductionAmount).toBe(1153.85);
    expect(oneFullDay.netPayable).toBe(28846.15);

    const oneHalfDay = calculateSalary({ ...base, absentDays: 0, halfAbsentDays: 1 });
    expect(oneHalfDay.deductionAmount).toBe(576.92);
    expect(oneHalfDay.netPayable).toBe(29423.08);

    const twoFullDays = calculateSalary({ ...base, absentDays: 2, halfAbsentDays: 0 });
    expect(twoFullDays.deductionAmount).toBe(2307.7);
    expect(twoFullDays.netPayable).toBe(27692.3);

    const mixed = calculateSalary({
      ...base,
      absentDays: 1,
      halfAbsentDays: 1,
      unpaidLeaveDays: 1,
    });
    // 1153.85 + 576.92 + 1153.85 = 2884.62
    expect(mixed.deductionAmount).toBe(2884.62);
    expect(mixed.netPayable).toBe(27115.38);
  });

  it('never returns a negative net payable', () => {
    const result = calculateSalary({
      salaryType: SalaryType.MONTHLY_FIXED,
      monthlySalary: 1000,
      dailyRate: 0,
      workingDays: 26,
      presentDays: 0,
      absentDays: 100,
      halfAbsentDays: 0,
      unpaidLeaveDays: 100,
    });
    expect(result.netPayable).toBe(0);
  });

  it('computes deductions for a different month working-day count (not hardcoded 26)', () => {
    const result = calculateSalary({
      salaryType: SalaryType.MONTHLY_FIXED,
      monthlySalary: 26000,
      dailyRate: 0,
      workingDays: 22,
      presentDays: 19,
      absentDays: 2,
      halfAbsentDays: 1,
      unpaidLeaveDays: 0,
    });
    // per day = 1181.82; half = 590.91; total = 2*1181.82 + 590.91 = 2954.55
    expect(result.perDaySalary).toBe(1181.82);
    expect(result.deductionAmount).toBe(2954.55);
    expect(result.netPayable).toBe(23045.45);
  });

  it('uses working days after excluding weekly offs and holidays (30,000 / 24 = 1,250)', () => {
    // 30 calendar days - 4 Sundays - 2 applicable holidays = 24 working days.
    const result = calculateSalary({
      salaryType: SalaryType.MONTHLY_FIXED,
      monthlySalary: 30000,
      dailyRate: 0,
      workingDays: 24,
      presentDays: 22,
      absentDays: 1,
      halfAbsentDays: 1,
      unpaidLeaveDays: 0,
    });
    expect(result.perDaySalary).toBe(1250);
    expect(result.deductionAmount).toBe(1875);
    expect(result.netPayable).toBe(28125);
  });
});

describe('calculateSalary — DAILY_WAGE (unchanged)', () => {
  it('computes DAILY_WAGE with half-day attendance (0.5)', () => {
    const result = calculateSalary({
      salaryType: SalaryType.DAILY_WAGE,
      monthlySalary: 0,
      dailyRate: 1000,
      presentDays: 10.5,
      absentDays: 0,
      halfAbsentDays: 0,
      unpaidLeaveDays: 0,
      workingDays: 26,
    });
    expect(result.deductionAmount).toBe(0);
    expect(result.netPayable).toBe(10500);
    expect(result.perDaySalary).toBe(1000);
  });
});

describe('calculateStatutoryBreakdown', () => {
  it('applies EPF 15,000 basic cap and excludes ESI above 21,000 gross', () => {
    const res = calculateStatutoryBreakdown(40000);
    expect(res.basic).toBe(20000);
    expect(res.epfEmployee).toBe(1800); // 12% of 15,000 cap
    expect(res.epfEmployer).toBe(1800);
    expect(res.esiEmployee).toBe(0);
    expect(res.esiEmployer).toBe(0);
  });

  it('computes ESI employee (0.75%) and employer (3.25%) for gross <= 21,000', () => {
    const res = calculateStatutoryBreakdown(20000);
    expect(res.basic).toBe(10000);
    expect(res.epfEmployee).toBe(1200);
    expect(res.esiEmployee).toBe(150);
    expect(res.esiEmployer).toBe(650);
    expect(res.totalEmployeeDeductions).toBe(1350);
  });
});
