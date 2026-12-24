-- An audit entry without an author belongs to the organization it was written
-- for. Entries with an author belong to the organization of that account.
ALTER TABLE "public"."audit_logs" ADD COLUMN IF NOT EXISTS "organizationId" UUID;

-- Existing entries without an author about an account or about a status change
-- by an automation rule get the organization of that record.
UPDATE "public"."audit_logs" AS log
SET "organizationId" = account."organizationId"
FROM "public"."user" AS account
WHERE log."userId" IS NULL
  AND log."organizationId" IS NULL
  AND log."entity" = 'user'
  AND log."entityId" = account."userid";

UPDATE "public"."audit_logs" AS log
SET "organizationId" = item."organizationId"
FROM "public"."asset" AS item
WHERE log."userId" IS NULL
  AND log."organizationId" IS NULL
  AND log."entity" = 'asset'
  AND log."entityId" = item."assetid"
  AND log."details" LIKE '%"automationRule"%';

-- They go with the organization, like its other records.
ALTER TABLE "public"."audit_logs" DROP CONSTRAINT IF EXISTS "audit_logs_organizationId_fkey";
ALTER TABLE "public"."audit_logs" ADD CONSTRAINT "audit_logs_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "public"."organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
