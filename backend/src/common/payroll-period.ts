import { PayrollBatchStatus, Prisma } from '@prisma/client';

const PAYROLL_LOCK = 7001;

export const monthKey = (year: number, month: number): string =>
  `${year}-${String(month).padStart(2, '0')}`;

/** Only one payroll of a month can be created or finalized at a time. */
export async function lockPayrollMonth(tx: Prisma.TransactionClient, year: number, month: number) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${PAYROLL_LOCK}::int, ${year * 100 + month}::int)`;
}

/**
 * Waits for changes to people, their leave and their salary that have already started, and
 * holds back new ones until the payroll is finalized. Those changes lock the person's row.
 */
export async function lockPeople(tx: Prisma.TransactionClient) {
  await tx.$executeRaw`SELECT "id" FROM "users" ORDER BY "id" FOR SHARE`;
}

/** For corrections: they wait for a payroll that is being finalized, but not for each other. */
export async function waitForPayrollMonth(tx: Prisma.TransactionClient, date: Date) {
  const period = date.getUTCFullYear() * 100 + date.getUTCMonth() + 1;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(${PAYROLL_LOCK}::int, ${period}::int)`;
}

/** Finalized months (YYYY-MM) from one date to another. A change there needs a correction. */
export async function finalizedPayrollMonths(
  db: Prisma.TransactionClient,
  from: Date,
  to?: Date,
): Promise<string[]> {
  const finalized = await db.payrollBatch.findMany({
    where: { status: PayrollBatchStatus.FINALIZED, year: { gte: from.getUTCFullYear() } },
    select: { year: true, month: true },
  });
  const first = from.toISOString().slice(0, 7);
  const last = to?.toISOString().slice(0, 7);
  return [...new Set(finalized.map((b) => monthKey(b.year, b.month)))]
    .filter((month) => month >= first && (!last || month <= last))
    .sort();
}
