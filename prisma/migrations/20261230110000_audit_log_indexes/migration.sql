-- Deleting a member or an organization looks for its log entries. Without these
-- indexes each member costs a scan of the whole activity log.
-- IF NOT EXISTS: a database made with "prisma db push" has the first one.
CREATE INDEX IF NOT EXISTS "audit_logs_userId_idx" ON "public"."audit_logs"("userId");
CREATE INDEX IF NOT EXISTS "audit_logs_organizationId_idx" ON "public"."audit_logs"("organizationId");
