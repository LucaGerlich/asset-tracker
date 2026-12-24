-- For license.expiring: the expiry date a licence was last announced for.
ALTER TABLE "public"."licence" ADD COLUMN IF NOT EXISTS "expiringNotifiedFor" DATE;

ALTER TABLE "public"."asset_events" ADD COLUMN IF NOT EXISTS "userId" UUID;

-- Assignments and returns, recorded only while a webhook listens for them.
CREATE OR REPLACE FUNCTION "public"."record_asset_assignment_event"(
  event_kind TEXT, asset_id UUID, user_id UUID
) RETURNS void AS $$
BEGIN
  INSERT INTO "public"."asset_events" ("assetId", "organizationId", "kind", "userId")
  SELECT a."assetid", a."organizationId", event_kind, user_id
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

CREATE OR REPLACE FUNCTION "public"."record_asset_assignment_change"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD."userid" = NEW."userid" AND OLD."assetid" = NEW."assetid" THEN
      RETURN NEW;
    END IF;
  END IF;
  IF TG_OP <> 'INSERT' THEN
    PERFORM "public"."record_asset_assignment_event"('unassigned', OLD."assetid", OLD."userid");
  END IF;
  IF TG_OP <> 'DELETE' THEN
    PERFORM "public"."record_asset_assignment_event"('assigned', NEW."assetid", NEW."userid");
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS "asset_assignment_changed" ON "public"."userAssets";
CREATE TRIGGER "asset_assignment_changed"
  AFTER INSERT OR DELETE OR UPDATE OF "userid", "assetid" ON "public"."userAssets"
  FOR EACH ROW
  EXECUTE FUNCTION "public"."record_asset_assignment_change"();
