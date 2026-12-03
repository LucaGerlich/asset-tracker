-- Licence keys are stored encrypted. The ciphertext differs on every write, so duplicate
-- detection moves to a keyed hash of the key (written by the application and backfilled by
-- scripts/encrypt-licence-keys.ts). A NULL hash never conflicts (PostgreSQL treats NULLs as
-- distinct), so rows that are not converted yet keep working.
-- Order: add the column and the new unique index first so uniqueness is never unenforced,
-- then drop the old unique on the key, then rebuild the full-text column without the key,
-- then scrub keys from the audit log.

ALTER TABLE "public"."licence" ADD COLUMN IF NOT EXISTS "licencekeyHash" VARCHAR(64);

CREATE UNIQUE INDEX IF NOT EXISTS "licence_organizationId_licencekeyHash_key"
  ON "public"."licence"("organizationId", "licencekeyHash");

ALTER TABLE "public"."licence" DROP CONSTRAINT IF EXISTS "licence_organizationId_licencekey_key";
DROP INDEX IF EXISTS "public"."licence_organizationId_licencekey_key";

-- The generated search column indexed the key in plaintext. Rebuild it from the email only.
DROP INDEX IF EXISTS "public"."idx_licence_search";
ALTER TABLE "public"."licence" DROP COLUMN IF EXISTS "search_vector";
ALTER TABLE "public"."licence" ADD COLUMN "search_vector" tsvector
  GENERATED ALWAYS AS (
    to_tsvector('english', coalesce("licensedtoemail", ''))
  ) STORED;
CREATE INDEX IF NOT EXISTS "idx_licence_search" ON "public"."licence" USING GIN ("search_vector");

-- Licence keys were written to the audit log in plaintext. Replace them in existing rows.
-- Text-level replace, so a row with malformed JSON cannot abort the migration.
UPDATE "public"."audit_logs"
SET "details" = regexp_replace("details", '"(licencekey|licenceKey)"\s*:\s*"(\\.|[^"\\])*"', '"\1":"[redacted]"', 'g')
WHERE "details" ~ '"(licencekey|licenceKey)"\s*:\s*"';
