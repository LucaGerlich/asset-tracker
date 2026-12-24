-- Changes to assets that the application acts on after they are committed.
-- Recorded by the database, so that every way of writing is covered.
CREATE TABLE IF NOT EXISTS "public"."asset_events" (
  "id" SERIAL NOT NULL,
  "assetId" UUID NOT NULL,
  "organizationId" UUID,
  "kind" VARCHAR(20) NOT NULL,
  "fromStatusId" UUID,
  "toStatusId" UUID,
  "createdAt" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "asset_events_pkey" PRIMARY KEY ("id")
);

-- A status change is recorded only when a rule of the organization waits for
-- it. A rule's own change sets app.skip_status_events for its transaction.
CREATE OR REPLACE FUNCTION "public"."record_asset_status_event"() RETURNS trigger AS $$
BEGIN
  IF COALESCE(current_setting('app.skip_status_events', true), '') <> 'on'
    AND EXISTS (
      SELECT 1 FROM "public"."automation_rules"
      WHERE "organizationId" = NEW."organizationId"
        AND "trigger" = 'asset_status_change'
        AND "isActive"
    )
  THEN
    INSERT INTO "public"."asset_events"
      ("assetId", "organizationId", "kind", "fromStatusId", "toStatusId")
    VALUES
      (NEW."assetid", NEW."organizationId", 'status', OLD."statustypeid", NEW."statustypeid");
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS "asset_status_changed" ON "public"."asset";
CREATE TRIGGER "asset_status_changed"
  AFTER UPDATE OF "statustypeid" ON "public"."asset"
  FOR EACH ROW
  WHEN (OLD."statustypeid" IS DISTINCT FROM NEW."statustypeid")
  EXECUTE FUNCTION "public"."record_asset_status_event"();
