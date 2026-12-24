-- A category that still has components can no longer be deleted: the previous
-- constraint removed the components and their check-out history with it.
ALTER TABLE "public"."components"
  DROP CONSTRAINT IF EXISTS "components_categoryId_fkey";

ALTER TABLE "public"."components"
  ADD CONSTRAINT "components_categoryId_fkey"
  FOREIGN KEY ("categoryId") REFERENCES "public"."component_categories"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
