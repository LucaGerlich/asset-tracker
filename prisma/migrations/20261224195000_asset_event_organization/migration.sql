-- Waiting events belong to their organization and go with it.
DELETE FROM "public"."asset_events" e
WHERE e."organizationId" IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM "public"."organizations" o WHERE o."id" = e."organizationId"
  );

ALTER TABLE "public"."asset_events"
  DROP CONSTRAINT IF EXISTS "asset_events_organizationId_fkey";
ALTER TABLE "public"."asset_events"
  ADD CONSTRAINT "asset_events_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "public"."organizations"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
