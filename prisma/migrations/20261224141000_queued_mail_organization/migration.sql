-- A queued mail to an address without an account belongs to the organization it
-- was sent for. Mails to an account belong to the organization of that account.
ALTER TABLE "public"."notification_queue" ADD COLUMN IF NOT EXISTS "organizationId" UUID;
