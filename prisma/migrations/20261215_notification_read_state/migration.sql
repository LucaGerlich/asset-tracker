-- Separate the bell's read state from the email delivery status.
-- Until now "status" meant both: reading a notification marked it "sent" (so its mail was
-- never delivered) and a delivered mail removed it from the unread count.
-- Rows that already left "pending" were read or delivered; mark them read so only
-- genuinely pending rows stay unread.

ALTER TABLE "public"."notification_queue"
  ADD COLUMN IF NOT EXISTS "readAt" TIMESTAMP(6);

CREATE INDEX IF NOT EXISTS "notification_queue_userId_readAt_idx"
  ON "public"."notification_queue"("userId", "readAt");

UPDATE "public"."notification_queue"
  SET "readAt" = "createdAt"
  WHERE "status" <> 'pending' AND "readAt" IS NULL;
