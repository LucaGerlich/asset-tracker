-- Licence keys were written to stored webhook deliveries and to the audit log in plaintext.
-- Replace the string values in existing rows. Text-level replace, so a row with an unexpected
-- shape cannot abort the migration; the key name is kept through the capture group.
-- Only rows that match are touched.

-- webhook_deliveries.payload (jsonb): "licenceKey" / "licenseKey" at any depth.
UPDATE "public"."webhook_deliveries"
SET "payload" = regexp_replace("payload"::text, '"(licen[cs]e[_-]?key)"\s*:\s*"(\\.|[^"\\])*"', '"\1":"[redacted]"', 'gi')::jsonb
WHERE "payload"::text ~* '"licen[cs]e[_-]?key"\s*:\s*"';

-- The seat unassignment event used the key as the licence name.
UPDATE "public"."webhook_deliveries"
SET "payload" = regexp_replace("payload"::text, '"(licenceName)"\s*:\s*"(\\.|[^"\\])*"', '"\1":"[redacted]"', 'g')::jsonb
WHERE "event" = 'license.seat_unassigned' AND "payload"::text ~ '"licenceName"\s*:\s*"';

-- audit_logs.details (text): every spelling the runtime redaction pattern covers.
UPDATE "public"."audit_logs"
SET "details" = regexp_replace("details", '"(licen[cs]e[_-]?key)"\s*:\s*"(\\.|[^"\\])*"', '"\1":"[redacted]"', 'gi')
WHERE "details" ~* '"licen[cs]e[_-]?key"\s*:\s*"(?!\[redacted\]")';
