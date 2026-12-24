-- What went wrong when an automation rule last ran, shown to administrators.
ALTER TABLE "public"."automation_rules" ADD COLUMN IF NOT EXISTS "lastError" TEXT;
