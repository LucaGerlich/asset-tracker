-- "Overdue" is no longer a status: the reminder is recorded in its own column
-- and the request stays "approved" until the item is back.
ALTER TABLE "public"."item_requests"
  ADD COLUMN IF NOT EXISTS "overdueNotifiedAt" TIMESTAMP(6);

UPDATE "public"."item_requests"
SET "overdueNotifiedAt" = "updatedAt"
WHERE "status" = 'overdue' AND "overdueNotifiedAt" IS NULL;

-- An approved consumable request is final, so it no longer counts as open and
-- the same consumable can be requested again. Create before dropping so that
-- uniqueness is never unenforced.
CREATE UNIQUE INDEX IF NOT EXISTS "item_requests_open_unique"
ON "public"."item_requests"("entityType", "entityId", "userId")
WHERE "status" NOT IN ('returned', 'rejected', 'cancelled')
  AND NOT ("entityType" = 'consumable' AND "status" = 'approved');

DROP INDEX IF EXISTS "public"."item_requests_open_per_user";

-- Close requests whose item no longer exists.
UPDATE "public"."item_requests" AS r
SET "status" = CASE WHEN r."status" = 'pending' THEN 'cancelled' ELSE 'returned' END,
    "returnedAt" = CASE WHEN r."status" = 'pending' THEN r."returnedAt" ELSE CURRENT_TIMESTAMP END,
    "updatedAt" = CURRENT_TIMESTAMP
WHERE r."status" NOT IN ('returned', 'rejected', 'cancelled')
  AND (
    (r."entityType" = 'asset' AND NOT EXISTS (
      SELECT 1 FROM "public"."asset" AS i WHERE i."assetid" = r."entityId"))
    OR (r."entityType" = 'accessory' AND NOT EXISTS (
      SELECT 1 FROM "public"."accessories" AS i WHERE i."accessorieid" = r."entityId"))
    OR (r."entityType" = 'consumable' AND NOT EXISTS (
      SELECT 1 FROM "public"."consumable" AS i WHERE i."consumableid" = r."entityId"))
    OR (r."entityType" = 'licence' AND NOT EXISTS (
      SELECT 1 FROM "public"."licence" AS i WHERE i."licenceid" = r."entityId"))
  );

-- Close requests for items the person no longer holds.
UPDATE "public"."item_requests" AS r
SET "status" = 'returned',
    "returnedAt" = CURRENT_TIMESTAMP,
    "updatedAt" = CURRENT_TIMESTAMP
WHERE r."status" IN ('approved', 'return_pending', 'overdue')
  AND (
    (r."entityType" = 'asset' AND NOT EXISTS (
      SELECT 1 FROM "public"."userAssets" AS h
      WHERE h."assetid" = r."entityId" AND h."userid" = r."userId"))
    OR (r."entityType" = 'accessory' AND NOT EXISTS (
      SELECT 1 FROM "public"."userAccessoires" AS h
      WHERE h."accessorieid" = r."entityId" AND h."userid" = r."userId"))
    OR (r."entityType" = 'licence'
      AND NOT EXISTS (
        SELECT 1 FROM "public"."licence" AS h
        WHERE h."licenceid" = r."entityId" AND h."licenceduserid" = r."userId")
      AND NOT EXISTS (
        SELECT 1 FROM "public"."licence_seat_assignments" AS s
        WHERE s."licenceId" = r."entityId" AND s."userId" = r."userId"
          AND s."unassignedAt" IS NULL))
  );

-- An asset has one approved or returning request. Should a second overdue one
-- exist for the same asset, it is closed instead of reopened.
UPDATE "public"."item_requests" AS r
SET "status" = 'returned',
    "returnedAt" = CURRENT_TIMESTAMP,
    "updatedAt" = CURRENT_TIMESTAMP
WHERE r."status" = 'overdue'
  AND r."entityType" = 'asset'
  AND EXISTS (
    SELECT 1 FROM "public"."item_requests" AS o
    WHERE o."entityType" = 'asset' AND o."entityId" = r."entityId"
      AND o."id" <> r."id"
      AND (o."status" IN ('approved', 'return_pending')
        OR (o."status" = 'overdue' AND o."id" < r."id"))
  );

-- What is left is still with the person.
UPDATE "public"."item_requests"
SET "status" = 'approved', "updatedAt" = CURRENT_TIMESTAMP
WHERE "status" = 'overdue';
