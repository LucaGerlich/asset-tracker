-- A directory sync log belongs to the organization the sync ran for. Older rows
-- and those of the scheduled sync, which runs for none, stay without one.
ALTER TABLE "public"."ldap_sync_logs" ADD COLUMN IF NOT EXISTS "organizationId" UUID;

-- They go with the organization, like its other records.
ALTER TABLE "public"."ldap_sync_logs" DROP CONSTRAINT IF EXISTS "ldap_sync_logs_organizationId_fkey";
ALTER TABLE "public"."ldap_sync_logs" ADD CONSTRAINT "ldap_sync_logs_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "public"."organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
