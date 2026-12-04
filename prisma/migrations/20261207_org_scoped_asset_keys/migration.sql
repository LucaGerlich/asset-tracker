-- Asset tag and serial number unique per organization instead of globally.
-- Two tenants could not use the same tag or serial number, and a rejected value
-- revealed that another tenant already used it.
-- Every existing row satisfies the narrower composite constraint (it is implied by the old
-- global one), so the new indexes cannot fail on existing data. A NULL organizationId never
-- conflicts (PostgreSQL treats NULLs as distinct).
-- Order: create the composite index first so uniqueness is never unenforced, then drop the
-- global one.

CREATE UNIQUE INDEX IF NOT EXISTS "asset_organizationId_assettag_key"
  ON "public"."asset"("organizationId", "assettag");
-- Dropped as a constraint first in case the database created it that way (a constraint
-- cannot be removed with DROP INDEX), then as a plain index.
ALTER TABLE "public"."asset" DROP CONSTRAINT IF EXISTS "asset_assettag_key";
DROP INDEX IF EXISTS "public"."asset_assettag_key";

CREATE UNIQUE INDEX IF NOT EXISTS "asset_organizationId_serialnumber_key"
  ON "public"."asset"("organizationId", "serialnumber");
ALTER TABLE "public"."asset" DROP CONSTRAINT IF EXISTS "asset_serialnumber_key";
DROP INDEX IF EXISTS "public"."asset_serialnumber_key";

-- Assets without an organization keep the old protection. A composite index treats NULLs as
-- distinct, so it no longer stops two org-less assets from sharing a tag or serial number.
-- These partial indexes cannot fail on existing data: until this migration the global unique
-- indexes enforced exactly this for every row, org-less rows included.
CREATE UNIQUE INDEX IF NOT EXISTS "asset_assettag_no_org_key"
  ON "public"."asset"("assettag") WHERE "organizationId" IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "asset_serialnumber_no_org_key"
  ON "public"."asset"("serialnumber") WHERE "organizationId" IS NULL;
