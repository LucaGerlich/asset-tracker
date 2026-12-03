-- Licence keys were stored in plaintext in the audit log and in stored webhook deliveries.
-- This replaces them in existing rows. Three cases are cleaned:
--   1. Structured JSON (audit_logs.details, webhook_deliveries.payload): the JSON is walked
--      and the whole value, whatever its type (string, change entry {"from", "to"}, array,
--      object), is replaced under every key whose name contains licence/license key, as the
--      runtime redaction rule does. A string value that itself holds JSON, or an escaped or
--      truncated JSON fragment, is cleaned as well.
--   2. Text that is not valid JSON (audit_logs.details): the quoted key/value pairs are
--      replaced at the text level, including escaped quotes and a value cut off before its
--      closing quote.
--   3. Diagnostic text of webhook deliveries (response, error): such a value can echo the
--      payload in any shape, so it is replaced as a whole when it mentions a licence key.
--      The seat unassignment event used the key as the licence name, so its payload entry
--      licenceName is replaced and its diagnostic texts are replaced as a whole.
-- Nothing in this file can abort on a malformed row, and running it twice changes nothing.
-- The helper functions live in the session-local pg_temp schema and are not kept.

-- Parse text as JSON; NULL instead of an error when it is not valid JSON.
CREATE FUNCTION pg_temp.try_jsonb(t text) RETURNS jsonb
LANGUAGE plpgsql AS $$
BEGIN
  RETURN t::jsonb;
EXCEPTION WHEN others THEN
  RETURN NULL;
END;
$$;

-- Replace the whole value under every object key that contains licen[cs]e[-_]?key, and clean
-- strings that carry such data. Where the line is drawn for a string value (under any other
-- key, in an array, or at the top level):
--   * it holds JSON (object or array) that mentions the pattern: that JSON is cleaned
--     recursively and stored back as a string;
--   * it holds a fragment that looks like a key/value pair (the pattern, optional
--     backslashes, a quote, optional whitespace, a colon): the whole string is replaced;
--   * a plain sentence that merely contains the words ("licence key expires soon") stays.
CREATE FUNCTION pg_temp.redact_licence_keys(j jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  result jsonb;
  inner_json jsonb;
  inner_redacted jsonb;
  s text;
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
  ELSIF jsonb_typeof(j) = 'string' THEN
    s := j #>> '{}';
    IF s !~* 'licen[cs]e[-_]?key' THEN
      RETURN j;
    END IF;
    inner_json := pg_temp.try_jsonb(s);
    IF inner_json IS NOT NULL AND jsonb_typeof(inner_json) IN ('object', 'array') THEN
      inner_redacted := pg_temp.redact_licence_keys(inner_json);
      IF inner_redacted = inner_json THEN
        RETURN j;
      END IF;
      RETURN to_jsonb(inner_redacted::text);
    END IF;
    IF s ~* 'licen[cs]e[-_]?key\\*"\s*:' THEN
      RETURN '"[redacted]"'::jsonb;
    END IF;
  END IF;
  RETURN j;
END;
$$;

-- Text column: JSON walk when the text is valid JSON (rewritten only when something changed);
-- otherwise a text-level replace of key/value pairs: plain quotes, escaped quotes, and a
-- value cut off before its closing quote (replaced up to the end of the text).
CREATE FUNCTION pg_temp.scrub_text(t text) RETURNS text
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
  IF parsed IS NOT NULL THEN
    redacted := pg_temp.redact_licence_keys(parsed);
    RETURN CASE WHEN redacted = parsed THEN t ELSE redacted::text END;
  END IF;
  out_text := regexp_replace(t, '(\\+")([^"\\]*licen[cs]e[_-]?key[^"\\]*)(\\+")(\s*:\s*)(\\+")(?:[^\\"]|\\[^"])*(\\+")', '\1\2\3\4\5[redacted]\6', 'gi');
  out_text := regexp_replace(out_text, '"([^"\\]*licen[cs]e[_-]?key[^"\\]*)"\s*:\s*"(\\.|[^"\\])*"', '"\1":"[redacted]"', 'gi');
  out_text := regexp_replace(out_text, '(licen[cs]e[_-]?key[^"\\]*\\*"\s*:\s*\\*")(?:[^\\"]|\\[^"])*$', '\1[redacted]', 'i');
  RETURN out_text;
END;
$$;

-- audit_logs.details (text)
UPDATE "public"."audit_logs"
SET "details" = pg_temp.scrub_text("details")
WHERE "details" ~* 'licen[cs]e[-_]?key'
  AND pg_temp.scrub_text("details") IS DISTINCT FROM "details";

-- webhook_deliveries.payload (jsonb)
UPDATE "public"."webhook_deliveries"
SET "payload" = pg_temp.redact_licence_keys("payload")
WHERE "payload"::text ~* 'licen[cs]e[-_]?key'
  AND pg_temp.redact_licence_keys("payload") IS DISTINCT FROM "payload";

UPDATE "public"."webhook_deliveries"
SET "payload" = regexp_replace("payload"::text, '"(licenceName)"\s*:\s*"(\\.|[^"\\])*"', '"\1":"[redacted]"', 'g')::jsonb
WHERE "event" = 'license.seat_unassigned'
  AND "payload"::text ~ '"licenceName"\s*:\s*"(?!\[redacted\]")';

-- webhook_deliveries.response and .error: diagnostics, replaced as a whole
UPDATE "public"."webhook_deliveries"
SET "response" = '[redacted]'
WHERE "response" IS NOT NULL
  AND "response" <> '[redacted]'
  AND ("response" ~* 'licen[cs]e[-_]?key' OR ("event" = 'license.seat_unassigned' AND "response" <> ''));

UPDATE "public"."webhook_deliveries"
SET "error" = '[redacted]'
WHERE "error" IS NOT NULL
  AND "error" <> '[redacted]'
  AND ("error" ~* 'licen[cs]e[-_]?key' OR ("event" = 'license.seat_unassigned' AND "error" <> ''));
