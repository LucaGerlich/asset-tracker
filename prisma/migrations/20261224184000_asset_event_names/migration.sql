-- Name and tag as they were when the assignment changed: the asset may be
-- deleted in the same transaction, before the event is sent.
ALTER TABLE "public"."asset_events" ADD COLUMN IF NOT EXISTS "assetName" TEXT;
ALTER TABLE "public"."asset_events" ADD COLUMN IF NOT EXISTS "assetTag" TEXT;

CREATE OR REPLACE FUNCTION "public"."record_asset_assignment_event"(
  event_kind TEXT, asset_id UUID, user_id UUID
) RETURNS void AS $$
BEGIN
  INSERT INTO "public"."asset_events"
    ("assetId", "organizationId", "kind", "userId", "assetName", "assetTag")
  SELECT a."assetid", a."organizationId", event_kind, user_id, a."assetname", a."assettag"
    FROM "public"."asset" a
    WHERE a."assetid" = asset_id
      AND EXISTS (
        SELECT 1 FROM "public"."webhooks" w
        WHERE w."isActive"
          AND ('asset.' || event_kind) = ANY (w."events")
          AND (w."organizationId" IS NULL OR w."organizationId" = a."organizationId")
      );
END;
$$ LANGUAGE plpgsql;
