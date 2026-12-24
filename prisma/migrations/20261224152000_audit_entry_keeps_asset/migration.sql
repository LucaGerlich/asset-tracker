-- An audit entry records what was checked. It keeps name and tag of the asset
-- and stays when the asset is deleted, instead of disappearing with it.
ALTER TABLE "public"."audit_entries" ADD COLUMN IF NOT EXISTS "assetName" TEXT;
ALTER TABLE "public"."audit_entries" ADD COLUMN IF NOT EXISTS "assetTag" TEXT;

UPDATE "public"."audit_entries" AS entry
SET "assetName" = asset."assetname", "assetTag" = asset."assettag"
FROM "public"."asset" AS asset
WHERE asset."assetid" = entry."assetId" AND entry."assetName" IS NULL;

ALTER TABLE "public"."audit_entries" ALTER COLUMN "assetId" DROP NOT NULL;

ALTER TABLE "public"."audit_entries" DROP CONSTRAINT IF EXISTS "audit_entries_assetId_fkey";
ALTER TABLE "public"."audit_entries" ADD CONSTRAINT "audit_entries_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "public"."asset"("assetid") ON DELETE SET NULL ON UPDATE CASCADE;
