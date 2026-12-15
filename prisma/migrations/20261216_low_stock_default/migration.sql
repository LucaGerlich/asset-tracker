-- Low-stock alerts are on by default for admins.
ALTER TABLE "public"."notification_preferences"
  ALTER COLUMN "emailLowStock" SET DEFAULT true;

-- Switch on rows that were never edited (created by the system with the old default).
-- Anyone who saved their preferences keeps their choice.
UPDATE "public"."notification_preferences"
  SET "emailLowStock" = true
  WHERE "updatedAt" = "createdAt" AND "emailLowStock" = false;
