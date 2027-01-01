-- The records of repeated requests used to hold the whole payroll with every salary.
-- The id is enough to find it again.
UPDATE "idempotency_keys"
SET "response" = jsonb_build_object('id', "response"->'id')
WHERE "endpoint" = 'POST /api/v1/payroll/generate';
