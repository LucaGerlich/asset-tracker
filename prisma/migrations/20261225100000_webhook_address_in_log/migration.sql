-- The audit log keeps where a webhook points to (scheme, host and port). Older
-- entries hold the whole address, whose path or query can be a key.
UPDATE "public"."audit_logs"
SET "details" = regexp_replace(
  "details",
  '"url":"([a-z][a-z0-9+.-]*://)(?:[^"/?#\\]*@)?([^"/?#\\]*)(?:[^"\\]|\\.)*"',
  '"url":"\1\2"',
  'gi'
)
WHERE "entity" = 'Webhook'
  AND "details" LIKE '%"url":"%';
