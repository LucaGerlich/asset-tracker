-- A queued mail to an address without an account belongs to the organization it
-- was sent for. Mails to an account belong to the organization of that account.
ALTER TABLE "public"."notification_queue" ADD COLUMN IF NOT EXISTS "organizationId" UUID;

-- They go with the organization, like its other records.
ALTER TABLE "public"."notification_queue" DROP CONSTRAINT IF EXISTS "notification_queue_organizationId_fkey";
ALTER TABLE "public"."notification_queue" ADD CONSTRAINT "notification_queue_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "public"."organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
