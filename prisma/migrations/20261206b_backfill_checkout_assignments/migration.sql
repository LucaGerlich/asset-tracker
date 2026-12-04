-- Before, checking an asset out to a user only wrote an asset_checkouts row.
-- Check-out now also creates the "userAssets" assignment, and returns, self-return
-- and "my assets" rely on it. Open user check-outs created earlier have no
-- assignment, so their holders could not return the asset or see it.
--
-- Create the missing assignment for every open user check-out whose asset has no
-- assignment at all. One row per asset (the most recent check-out wins), so an
-- asset that already has a holder is never touched. Re-running is harmless.
-- "userAssets" has no organization column, so there is nothing to copy there.

INSERT INTO "public"."userAssets" ("assetid", "userid", "creation_date")
SELECT DISTINCT ON (c."assetId") c."assetId", c."checkedOutTo", c."checkoutDate"
FROM "public"."asset_checkouts" c
WHERE c."status" IN ('checked_out', 'overdue')
  AND c."checkedOutToType" = 'user'
  AND c."checkedOutTo" IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM "public"."userAssets" ua WHERE ua."assetid" = c."assetId"
  )
ORDER BY c."assetId", c."checkoutDate" DESC;
