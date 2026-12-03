-- Webhook signing secrets were written to the audit log in plaintext by the
-- webhook update route. Replace them in existing rows. Text-level replace, so a
-- row with malformed JSON cannot abort the migration.
UPDATE "public"."audit_logs"
SET "details" = regexp_replace("details", '"secret"\s*:\s*"(\\.|[^"\\])*"', '"secret":"[redacted]"', 'g')
WHERE "entity" = 'Webhook' AND "details" LIKE '%"secret"%';
