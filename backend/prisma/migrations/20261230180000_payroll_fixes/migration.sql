-- Payroll fixes. Nothing is deleted and no finalized amount is changed.

-- One salary entry per person and start date. Of older duplicates the last one entered
-- counts, because the first one was the mistake; the others stay for the history.
ALTER TABLE "salary_config" ADD COLUMN "replacedAt" TIMESTAMP(3);

UPDATE "salary_config" AS older SET "replacedAt" = now()
WHERE EXISTS (
  SELECT 1 FROM "salary_config" AS newer
  WHERE newer."employeeId" = older."employeeId"
    AND newer."effectiveFrom" = older."effectiveFrom"
    AND (newer."createdAt", newer."id") > (older."createdAt", older."id")
);

CREATE UNIQUE INDEX "salary_config_one_per_date" ON "salary_config" ("employeeId", "effectiveFrom")
WHERE "replacedAt" IS NULL;

-- More details of each calculation. Empty in older payrolls.
ALTER TABLE "payroll_snapshots"
  ADD COLUMN "salaryType" "SalaryType",
  ADD COLUMN "employedDays" INTEGER,
  ADD COLUMN "grossSalary" DECIMAL(12,2),
  ADD COLUMN "absenceDeduction" DECIMAL(12,2),
  ADD COLUMN "unpaidLeaveDeduction" DECIMAL(12,2),
  ADD COLUMN "salaryPeriods" JSONB,
  ADD COLUMN "missingCheckOutDays" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "notes" TEXT[] DEFAULT ARRAY[]::TEXT[];

CREATE UNIQUE INDEX "payroll_snapshots_batchId_employeeId_key" ON "payroll_snapshots" ("batchId", "employeeId");

-- A month is finalized once. A later payroll of the same month is a correction of it.
ALTER TABLE "payroll_batches"
  ADD COLUMN "correctsBatchId" TEXT,
  ADD COLUMN "excludedEmployees" JSONB;

ALTER TABLE "payroll_batches" ADD CONSTRAINT "payroll_batches_correctsBatchId_fkey"
  FOREIGN KEY ("correctsBatchId") REFERENCES "payroll_batches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Months that were already finalized more than once: each one corrects the one before.
UPDATE "payroll_batches" AS b SET "correctsBatchId" = chain."previousId"
FROM (
  SELECT "id", lag("id") OVER (PARTITION BY "year", "month" ORDER BY "version") AS "previousId"
  FROM "payroll_batches" WHERE "status" = 'FINALIZED'
) AS chain
WHERE b."id" = chain."id" AND chain."previousId" IS NOT NULL;

CREATE UNIQUE INDEX "payroll_batches_finalized_once" ON "payroll_batches" ("year", "month")
WHERE "status" = 'FINALIZED' AND "correctsBatchId" IS NULL;

CREATE UNIQUE INDEX "payroll_batches_corrected_once" ON "payroll_batches" ("correctsBatchId")
WHERE "status" = 'FINALIZED' AND "correctsBatchId" IS NOT NULL;

-- The database itself refuses any change to a finalized payroll.
CREATE FUNCTION "payroll_refuse_finalized_change"() RETURNS trigger AS $$
BEGIN
  IF TG_TABLE_NAME = 'payroll_batches' THEN
    IF OLD."status" = 'FINALIZED' THEN
      RAISE EXCEPTION 'A finalized payroll cannot be changed';
    END IF;
  ELSE
    IF EXISTS (
      SELECT 1 FROM "payroll_batches"
      WHERE "status" = 'FINALIZED'
        AND "id" IN (
          CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE OLD."batchId" END,
          CASE WHEN TG_OP = 'DELETE' THEN NULL ELSE NEW."batchId" END
        )
    ) THEN
      RAISE EXCEPTION 'A finalized payroll cannot be changed';
    END IF;
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "payroll_batches_finalized" BEFORE UPDATE OR DELETE ON "payroll_batches"
FOR EACH ROW EXECUTE FUNCTION "payroll_refuse_finalized_change"();

CREATE TRIGGER "payroll_snapshots_finalized" BEFORE INSERT OR UPDATE OR DELETE ON "payroll_snapshots"
FOR EACH ROW EXECUTE FUNCTION "payroll_refuse_finalized_change"();
