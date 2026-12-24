-- The day a report subscription started on, so that a monthly one returns to
-- it after a shorter month.
ALTER TABLE "public"."report_schedules" ADD COLUMN "anchorDate" TIMESTAMP(6);

-- A monthly subscription that a short month moved off its day goes back to the
-- day it was created on. All others carry on from their next run.
UPDATE "public"."report_schedules"
SET "anchorDate" = "createdAt"
WHERE "frequency" = 'monthly'
  AND EXTRACT(DAY FROM "createdAt") >= 29
  AND EXTRACT(DAY FROM "nextRunAt") >= 28
  AND EXTRACT(DAY FROM "nextRunAt") < EXTRACT(DAY FROM "createdAt");
