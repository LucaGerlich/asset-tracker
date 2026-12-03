-- Optional idle logout per organization, in minutes. NULL (or 0) means off.
ALTER TABLE "public"."organizations" ADD COLUMN IF NOT EXISTS "autoLogoutMinutes" INTEGER;
