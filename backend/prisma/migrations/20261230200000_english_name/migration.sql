-- The name in English letters for payroll. Empty until an admin or HR enters it; the
-- original name stays as it is.
ALTER TABLE "users" ADD COLUMN "englishName" TEXT;

-- The name that is printed on the payslip. Empty in older payrolls.
ALTER TABLE "payroll_snapshots" ADD COLUMN "employeeName" TEXT;
