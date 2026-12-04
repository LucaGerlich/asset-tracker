-- Several people may queue for the same item, but each person has at most one open
-- request per item, and an asset has at most one approved or returning holder.
-- Both new partial unique indexes are implied by the old one, which allowed only one
-- open request per item at all, so they cannot fail on existing data.
-- Order: create the new indexes first so uniqueness is never unenforced, then drop the
-- old one.

CREATE UNIQUE INDEX IF NOT EXISTS "item_requests_open_per_user"
ON "public"."item_requests"("entityType", "entityId", "userId")
WHERE "status" NOT IN ('returned', 'rejected', 'cancelled');

CREATE UNIQUE INDEX IF NOT EXISTS "item_requests_asset_holder"
ON "public"."item_requests"("entityId")
WHERE "entityType" = 'asset' AND "status" IN ('approved', 'return_pending');

DROP INDEX IF EXISTS "public"."item_requests_active_unique";
