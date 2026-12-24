-- Clearing the bell hides entries. The rows stay: they are also the mail queue
-- and the record of which reminders were already sent.
ALTER TABLE "public"."notification_queue" ADD COLUMN "dismissedAt" TIMESTAMP(6);
