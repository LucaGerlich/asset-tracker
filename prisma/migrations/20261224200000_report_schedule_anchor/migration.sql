-- The day a report subscription started on, so that a monthly one returns to
-- it after a shorter month.
ALTER TABLE "public"."report_schedules" ADD COLUMN "anchorDate" TIMESTAMP(6);

-- Monthly subscriptions made on day 29 to 31 keep the day they were created on.
-- One that a short month moved off its day goes back to it with its next run,
-- which would otherwise come twice in that month. All others carry on from
-- their next run.
UPDATE "public"."report_schedules"
SET "anchorDate" = "createdAt",
    "nextRunAt" = "nextRunAt" + make_interval(days => (
      LEAST(
        EXTRACT(DAY FROM "createdAt"),
        EXTRACT(DAY FROM date_trunc('month', "nextRunAt") + INTERVAL '1 month - 1 day')
      ) - EXTRACT(DAY FROM "nextRunAt")
    )::int)
WHERE "frequency" = 'monthly'
  AND EXTRACT(DAY FROM "createdAt") >= 29
  AND EXTRACT(DAY FROM "nextRunAt") BETWEEN 28 AND EXTRACT(DAY FROM "createdAt");

-- One that was set to monthly later, on day 29 to 31, keeps the day it has now.
UPDATE "public"."report_schedules"
SET "anchorDate" = "nextRunAt"
WHERE "frequency" = 'monthly'
  AND "anchorDate" IS NULL
  AND EXTRACT(DAY FROM "nextRunAt") >= 29;
