-- The day a maintenance series started with. Without it a series on the 31st
-- stays on the 28th after February. Existing schedules start from the date they
-- have now.
ALTER TABLE "public"."maintenance_schedules" ADD COLUMN IF NOT EXISTS "startDate" DATE;

UPDATE "public"."maintenance_schedules" SET "startDate" = "nextDueDate" WHERE "startDate" IS NULL;
