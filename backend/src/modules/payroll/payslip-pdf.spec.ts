import { SalaryType } from '@prisma/client';
import { PDFDocument } from 'pdf-lib';
import { createPayslipPdf, PayslipInput } from './payslip-pdf';

const input = (employeeName: string): PayslipInput => ({
  employeeName,
  employeeCode: 'EMP-001',
  department: 'Field',
  month: 11,
  year: 2026,
  workingDays: 24,
  weeklyOffCount: 5,
  holidayCount: 1,
  holidayCalendarVersion: 'IN-2026.2',
  basicAmount: 12000,
  hraAmount: 4800,
  allowancesAmount: 7200,
  result: {
    salaryType: SalaryType.MONTHLY_FIXED,
    rate: 24000,
    perDaySalary: 1000,
    employedDays: 24,
    presentDays: 23,
    absentDays: 1,
    halfAbsentDays: 0,
    leaveDays: 0,
    unpaidLeaveDays: 0,
    grossSalary: 24000,
    absenceDeduction: 1000,
    unpaidLeaveDeduction: 0,
    deductionAmount: 1000,
    netPayable: 23000,
    missingCheckOutDays: 0,
    periods: [],
    notes: [],
  },
});

describe('createPayslipPdf', () => {
  it.each([
    'Ravi Kumar',
    'राहुल शर्मा',
    'श्रीकृष्ण त्रिपाठी',
    'Rahul राहुल',
    'সৌমিত্র চট্টোপাধ্যায়',
    'કૃષ્ણ પટેલ',
    'ਗੁਰਪ੍ਰੀਤ ਸਿੰਘ',
    'ಕೃಷ್ಣಮೂರ್ತಿ',
    'ശ്രീകുമാർ',
    'କୃଷ୍ଣ',
    'முருகன்',
    'శ్రీనివాస్',
    'محمد علي',
    'José Žižek',
  ])('has a letter for every sign of %s', async (name) => {
    const { bytes, hasMissingLetters } = await createPayslipPdf(input(name));
    expect(hasMissingLetters).toBe(false);
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1);
  });

  it('leaves out what no font can show instead of failing, and says so', async () => {
    const { bytes, hasMissingLetters } = await createPayslipPdf(input('Ravi 李雷 🙂\n'));
    expect(hasMissingLetters).toBe(true);
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1);
  });
});
