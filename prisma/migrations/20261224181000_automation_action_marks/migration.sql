-- Which action of which rule already acted on which record for which date, so
-- that the daily run acts once.
CREATE TABLE IF NOT EXISTS "public"."automation_action_marks" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "ruleId" UUID NOT NULL,
  "actionKey" VARCHAR(64) NOT NULL,
  "recordId" UUID NOT NULL,
  "dueKey" VARCHAR(40) NOT NULL,
  "assetId" UUID,
  "maintenanceId" UUID,
  "licenceId" UUID,
  "consumableId" UUID,
  "createdAt" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "automation_action_marks_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "automation_action_marks_ruleId_fkey" FOREIGN KEY ("ruleId")
    REFERENCES "public"."automation_rules"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "automation_action_marks_assetId_fkey" FOREIGN KEY ("assetId")
    REFERENCES "public"."asset"("assetid") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "automation_action_marks_maintenanceId_fkey" FOREIGN KEY ("maintenanceId")
    REFERENCES "public"."maintenance_schedules"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "automation_action_marks_licenceId_fkey" FOREIGN KEY ("licenceId")
    REFERENCES "public"."licence"("licenceid") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "automation_action_marks_consumableId_fkey" FOREIGN KEY ("consumableId")
    REFERENCES "public"."consumable"("consumableid") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "automation_action_marks_ruleId_actionKey_recordId_dueKey_key"
  ON "public"."automation_action_marks" ("ruleId", "actionKey", "recordId", "dueKey");
CREATE INDEX IF NOT EXISTS "automation_action_marks_assetId_idx"
  ON "public"."automation_action_marks" ("assetId");
CREATE INDEX IF NOT EXISTS "automation_action_marks_maintenanceId_idx"
  ON "public"."automation_action_marks" ("maintenanceId");
CREATE INDEX IF NOT EXISTS "automation_action_marks_licenceId_idx"
  ON "public"."automation_action_marks" ("licenceId");
CREATE INDEX IF NOT EXISTS "automation_action_marks_consumableId_idx"
  ON "public"."automation_action_marks" ("consumableId");

-- A stock that has recovered is reported again the next time it runs low. Done
-- here so that every way of changing a stock counts, however soon it falls again.
CREATE OR REPLACE FUNCTION "public"."clear_low_stock_marks"() RETURNS trigger AS $$
BEGIN
  DELETE FROM "public"."automation_action_marks"
    WHERE "consumableId" = NEW."consumableid";
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS "consumable_stock_recovered" ON "public"."consumable";
CREATE TRIGGER "consumable_stock_recovered"
  AFTER UPDATE OF "quantity", "minQuantity" ON "public"."consumable"
  FOR EACH ROW
  WHEN (NEW."minQuantity" <= 0 OR NEW."quantity" > NEW."minQuantity")
  EXECUTE FUNCTION "public"."clear_low_stock_marks"();
