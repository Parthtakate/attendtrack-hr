-- Launch fields: field staff may check in anywhere; the privacy notice a person accepted.
ALTER TABLE "users" ADD COLUMN "geofenceExempt" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "users" ADD COLUMN "consentVersion" TEXT;
ALTER TABLE "users" ADD COLUMN "consentAcceptedAt" TIMESTAMP(3);
