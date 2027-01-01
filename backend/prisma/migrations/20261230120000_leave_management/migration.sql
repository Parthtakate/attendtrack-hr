-- CreateEnum
CREATE TYPE "HalfDaySession" AS ENUM ('FIRST_HALF', 'SECOND_HALF');

-- AlterEnum
ALTER TYPE "LeaveStatus" ADD VALUE 'CANCELLED';

-- AlterTable
ALTER TABLE "leaves" ADD COLUMN     "cancelReason" TEXT,
ADD COLUMN     "cancelRequestReason" TEXT,
ADD COLUMN     "cancelRequestedAt" TIMESTAMP(3),
ADD COLUMN     "cancelledAt" TIMESTAMP(3),
ADD COLUMN     "cancelledBy" TEXT,
ADD COLUMN     "countedDates" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "days" DOUBLE PRECISION NOT NULL DEFAULT 0,
ADD COLUMN     "halfDaySession" "HalfDaySession";

-- AlterTable
ALTER TABLE "leave_balances" ALTER COLUMN "totalAllowed" DROP NOT NULL,
ALTER COLUMN "totalAllowed" DROP DEFAULT,
ALTER COLUMN "totalAllowed" SET DATA TYPE DOUBLE PRECISION,
ALTER COLUMN "used" SET DEFAULT 0,
ALTER COLUMN "used" SET DATA TYPE DOUBLE PRECISION;

-- AlterTable
ALTER TABLE "payroll_snapshots" ALTER COLUMN "presentDays" SET DATA TYPE DOUBLE PRECISION,
ALTER COLUMN "leaveDays" SET DATA TYPE DOUBLE PRECISION,
ALTER COLUMN "unpaidLeaveDays" SET DATA TYPE DOUBLE PRECISION;

-- CreateIndex
CREATE INDEX "leaves_employeeId_startDate_idx" ON "leaves"("employeeId", "startDate");

-- CreateIndex
CREATE INDEX "leaves_status_createdAt_idx" ON "leaves"("status", "createdAt" DESC);

-- AddForeignKey
ALTER TABLE "leaves" ADD CONSTRAINT "leaves_cancelledBy_fkey" FOREIGN KEY ("cancelledBy") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- The old server had no way to set an allowance and always stored 0.
UPDATE "leave_balances" SET "totalAllowed" = NULL WHERE "totalAllowed" = 0;

-- Leave that already exists was charged per calendar day, so that is what it gives back.
UPDATE "leaves" SET
  "countedDates" = ARRAY(
    SELECT to_char(d, 'YYYY-MM-DD')
    FROM generate_series("startDate"::timestamp, "endDate"::timestamp, interval '1 day') AS d
  ),
  "days" = CASE WHEN "isHalfDay" THEN 0.5 ELSE "endDate" - "startDate" + 1 END;

-- Requests that still wait are charged per working day once they are approved.
UPDATE "leaves" l SET
  "countedDates" = w."dates",
  "days" = cardinality(w."dates") * (CASE WHEN l."isHalfDay" THEN 0.5 ELSE 1 END)
FROM (
  SELECT p."id", ARRAY(
    SELECT d FROM unnest(p."countedDates") AS d
    WHERE to_char(d::date, 'DY') <> ALL (COALESCE(
        (SELECT "weeklyOffs" FROM "holiday_config" WHERE cardinality("weeklyOffs") > 0 LIMIT 1),
        ARRAY['SUN']
      ))
      AND NOT EXISTS (
        SELECT 1 FROM "company_holidays" h WHERE h."date" = d::date AND h."isActive"
      )
    ORDER BY d
  ) AS "dates"
  FROM "leaves" p WHERE p."status" = 'PENDING'
) w
WHERE w."id" = l."id";

-- Half-day leave used to block the whole day. Now the other half can be worked.
UPDATE "attendance" a SET "deletedAt" = now()
FROM "leaves" l
WHERE l."employeeId" = a."employeeId" AND l."startDate" = a."date"
  AND l."status" = 'APPROVED' AND l."isHalfDay" AND l."deletedAt" IS NULL
  AND a."status" = 'LEAVE' AND a."deviceId" = 'SYSTEM' AND a."deletedAt" IS NULL;

-- It also replaced the status of real attendance: what HR decided last, or the time worked.
UPDATE "attendance" a SET "status" = COALESCE(
  (
    SELECT (log."meta"->>'newStatus')::"AttendanceStatus" FROM "audit_logs" log
    WHERE log."targetId" = a."id" AND log."action" = 'ATTENDANCE_MANUAL_UPDATE'
      AND log."meta"->>'newStatus' <> 'LEAVE'
    ORDER BY log."createdAt" DESC LIMIT 1
  ),
  CASE WHEN a."checkOutAt" IS NOT NULL AND COALESCE(a."workDurationMin", 0) < 300
    THEN 'HALF_DAY' ELSE 'PRESENT' END::"AttendanceStatus"
)
FROM "leaves" l
WHERE l."employeeId" = a."employeeId" AND l."startDate" = a."date"
  AND l."status" = 'APPROVED' AND l."isHalfDay" AND l."deletedAt" IS NULL
  AND a."status" = 'LEAVE' AND a."deviceId" <> 'SYSTEM';

-- Half days were charged as full days, and leave over New Year only to the first year.
INSERT INTO "leave_balances" ("id", "employeeId", "year", "leaveType", "used", "updatedAt")
SELECT
  'MIG' || upper(substr(md5(l."employeeId" || left(d, 4) || l."type"::text), 1, 23)),
  l."employeeId",
  left(d, 4)::int,
  l."type",
  sum(CASE WHEN l."isHalfDay" THEN 0.5 ELSE 1 END),
  now()
FROM "leaves" l, unnest(l."countedDates") AS d
WHERE l."status" = 'APPROVED' AND l."type" <> 'UNPAID' AND l."deletedAt" IS NULL
GROUP BY l."employeeId", left(d, 4), l."type"
ON CONFLICT ("employeeId", "year", "leaveType") DO UPDATE SET "used" = EXCLUDED."used";

-- Checks that Prisma cannot describe in its schema.
ALTER TABLE "leaves"
  ADD CONSTRAINT "leaves_dates_check" CHECK ("startDate" <= "endDate"),
  ADD CONSTRAINT "leaves_half_day_check" CHECK (
    ("isHalfDay" AND "startDate" = "endDate") OR (NOT "isHalfDay" AND "halfDaySession" IS NULL)
  ),
  ADD CONSTRAINT "leaves_days_check" CHECK ("days" >= 0);

ALTER TABLE "leave_balances"
  ADD CONSTRAINT "leave_balances_used_check" CHECK ("used" >= 0),
  ADD CONSTRAINT "leave_balances_allowed_check" CHECK ("totalAllowed" >= 0),
  ADD CONSTRAINT "leave_balances_paid_check" CHECK ("leaveType" <> 'UNPAID');
