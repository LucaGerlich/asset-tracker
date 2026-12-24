-- A directory sync log belongs to the organization the sync ran for. Older rows
-- and those of the scheduled sync, which runs for none, stay without one.
ALTER TABLE "public"."ldap_sync_logs" ADD COLUMN IF NOT EXISTS "organizationId" UUID;
