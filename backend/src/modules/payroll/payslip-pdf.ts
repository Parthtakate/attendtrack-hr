import { SalaryType } from '@prisma/client';
import { PDFDocument } from 'pdf-lib';
import { PayrollResult } from './payroll-month';
import { TextWriter } from './pdf-text';

export interface PayslipInput {
  employeeName: string;
  employeeCode: string;
  department: string;
  month: number;
  year: number;
  workingDays: number;
  weeklyOffCount: number;
  holidayCount: number;
  holidayCalendarVersion: string;
  result: PayrollResult;
  basicAmount: number;
  hraAmount: number;
  allowancesAmount: number;
}

const inr = (amount: number) => `INR ${amount.toFixed(2)}`;
const rateLabel = (type: SalaryType) =>
  type === SalaryType.DAILY_WAGE ? 'Daily Rate' : 'Monthly Salary';

export async function createPayslipPdf(
  input: PayslipInput,
): Promise<{ bytes: Uint8Array; hasMissingLetters: boolean }> {
  const { result } = input;
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const writer = await TextWriter.create(doc);

  let y = 780;
  const draw = async (text: string, bold = false, size = 11) => {
    // A long name gets smaller letters instead of running off the page.
    const fitting = Math.min(size, (size * 495) / writer.widthOf(text, size, bold));
    await writer.draw(page, text, { x: 50, y, size: fitting, bold });
    y -= size + 10;
  };

  await draw('AttendTrack HR — Payslip', true, 18);
  await draw(`Period: ${String(input.month).padStart(2, '0')}/${input.year}`, false, 12);
  y -= 8;
  await draw(`Employee: ${input.employeeName} (${input.employeeCode})`, true);
  await draw(`Department: ${input.department}`);
  if (result.periods.length > 1) {
    for (const p of result.periods) {
      await draw(
        `${rateLabel(p.salaryType)} from ${p.from} to ${p.to}: ${inr(p.rate)} (${p.employedDays} working days)`,
      );
    }
  } else {
    await draw(`${rateLabel(result.salaryType)}: ${inr(result.rate)}`);
  }
  await draw(`Salary Before Deductions: ${inr(result.grossSalary)}`);
  await draw(`  Basic: ${inr(input.basicAmount)}`);
  await draw(`  HRA: ${inr(input.hraAmount)}`);
  await draw(`  Allowances: ${inr(input.allowancesAmount)}`);
  y -= 6;
  await draw(`Working Days in Month: ${input.workingDays}`);
  await draw(
    `  Excludes ${input.weeklyOffCount} weekly off(s) and ${input.holidayCount} holiday(s)`,
    false,
    9,
  );
  await draw(`  Holiday calendar: ${input.holidayCalendarVersion}`, false, 9);
  if (result.employedDays !== input.workingDays) {
    await draw(`Working Days Employed: ${result.employedDays}`);
  }
  if (result.periods.length === 1 && result.salaryType !== SalaryType.DAILY_WAGE) {
    await draw(`Per-Day Salary: ${inr(result.perDaySalary)}`);
  }
  await draw(`Present Days: ${result.presentDays}`);
  await draw(`Paid Leave Days: ${result.leaveDays}`);
  await draw(`Unpaid Leave Days: ${result.unpaidLeaveDays}`);
  await draw(`Full-Day Absences: ${result.absentDays}`);
  await draw(`Half-Day Absences: ${result.halfAbsentDays}`);
  y -= 6;
  await draw(`Absence Deduction: ${inr(result.absenceDeduction)}`);
  await draw(`Unpaid Leave Deduction: ${inr(result.unpaidLeaveDeduction)}`);
  await draw(`Total Deductions: ${inr(result.deductionAmount)}`);
  await draw(`Net Payable: ${inr(result.netPayable)}`, true, 14);
  y -= 20;
  await draw('This is a system-generated payslip.', false, 9);

  return { bytes: await doc.save(), hasMissingLetters: writer.hasMissingLetters };
}
