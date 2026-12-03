-- Licence keys were stored in plaintext in the audit log and in stored webhook deliveries.
-- This replaces them in existing rows. The records are cleaned by walking their JSON, so a
-- value is replaced whatever its type (string, change entry {"from", "to"}, array, nested
-- object) under every key whose name contains licence/license key, matching the runtime
-- redaction rule. Text that is not valid JSON falls back to a text-level replace of string
-- values. Nothing in this file can abort on a malformed row, and running it twice changes
-- nothing. The helper functions live in the session-local pg_temp schema and are not kept.

-- Parse text as JSON; NULL instead of an error when it is not valid JSON.
CREATE FUNCTION pg_temp.try_jsonb(t text) RETURNS jsonb
LANGUAGE plpgsql AS $$
BEGIN
  RETURN t::jsonb;
EXCEPTION WHEN others THEN
  RETURN NULL;
END;
$$;

-- Replace the whole value under every object key that contains licen[cs]e[-_]?key.
CREATE FUNCTION pg_temp.redact_licence_keys(j jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  result jsonb;
  k text;
  v jsonb;
BEGIN
  IF j IS NULL THEN
    RETURN NULL;
  END IF;
  IF jsonb_typeof(j) = 'object' THEN
    result := '{}'::jsonb;
    FOR k, v IN SELECT key, value FROM jsonb_each(j) LOOP
      IF k ~* 'licen[cs]e[-_]?key' THEN
        result := result || jsonb_build_object(k, '"[redacted]"'::jsonb);
      ELSE
        result := result || jsonb_build_object(k, pg_temp.redact_licence_keys(v));
      END IF;
    END LOOP;
    RETURN result;
  ELSIF jsonb_typeof(j) = 'array' THEN
    RETURN COALESCE(
      (SELECT jsonb_agg(pg_temp.redact_licence_keys(e) ORDER BY ord)
         FROM jsonb_array_elements(j) WITH ORDINALITY AS t(e, ord)),
      '[]'::jsonb
    );
  END IF;
  RETURN j;
END;
$$;

-- Text column: JSON walk when the text is valid JSON (and only rewritten when something
-- changed), text-level replace of string values otherwise. The licenceName entry of the seat
-- unassignment event held the licence key as its name.
CREATE FUNCTION pg_temp.scrub_text(t text, seat_event boolean) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE
  parsed jsonb;
  redacted jsonb;
  out_text text;
BEGIN
  IF t IS NULL THEN
    RETURN NULL;
  END IF;
  parsed := pg_temp.try_jsonb(t);
  IF parsed IS NULL THEN
    RETURN regexp_replace(t, '"([^"\\]*licen[cs]e[_-]?key[^"\\]*)"\s*:\s*"(\\.|[^"\\])*"', '"\1":"[redacted]"', 'gi');
  END IF;
  redacted := pg_temp.redact_licence_keys(parsed);
  out_text := CASE WHEN redacted = parsed THEN t ELSE redacted::text END;
  IF seat_event THEN
    out_text := regexp_replace(out_text, '"(licenceName)"\s*:\s*"(\\.|[^"\\])*"', '"\1":"[redacted]"', 'g');
  END IF;
  RETURN out_text;
END;
$$;

-- audit_logs.details (text)
UPDATE "public"."audit_logs"
SET "details" = pg_temp.scrub_text("details", false)
WHERE "details" ~* 'licen[cs]e[-_]?key'
  AND pg_temp.scrub_text("details", false) IS DISTINCT FROM "details";

-- webhook_deliveries.payload (jsonb)
UPDATE "public"."webhook_deliveries"
SET "payload" = pg_temp.redact_licence_keys("payload")
WHERE "payload"::text ~* 'licen[cs]e[-_]?key'
  AND pg_temp.redact_licence_keys("payload") IS DISTINCT FROM "payload";

UPDATE "public"."webhook_deliveries"
SET "payload" = regexp_replace("payload"::text, '"(licenceName)"\s*:\s*"(\\.|[^"\\])*"', '"\1":"[redacted]"', 'g')::jsonb
WHERE "event" = 'license.seat_unassigned'
  AND "payload"::text ~ '"licenceName"\s*:\s*"(?!\[redacted\]")';

-- webhook_deliveries.response and .error (text): they can echo the payload
UPDATE "public"."webhook_deliveries"
SET "response" = pg_temp.scrub_text("response", "event" = 'license.seat_unassigned')
WHERE "response" IS NOT NULL
  AND ("response" ~* 'licen[cs]e[-_]?key' OR ("event" = 'license.seat_unassigned' AND "response" ~ '"licenceName"'))
  AND pg_temp.scrub_text("response", "event" = 'license.seat_unassigned') IS DISTINCT FROM "response";

UPDATE "public"."webhook_deliveries"
SET "error" = pg_temp.scrub_text("error", "event" = 'license.seat_unassigned')
WHERE "error" IS NOT NULL
  AND ("error" ~* 'licen[cs]e[-_]?key' OR ("event" = 'license.seat_unassigned' AND "error" ~ '"licenceName"'))
  AND pg_temp.scrub_text("error", "event" = 'license.seat_unassigned') IS DISTINCT FROM "error";
