import { readdirSync, readFileSync } from "fs";
import path from "path";
import { describe, it, expect } from "vitest";

const API_DIR = path.join(__dirname, "..");

/** Handlers that check every value they use by hand, with the reason. */
const HAND_CHECKED: Record<string, string> = {
  "admin/api-keys/route.ts POST": "typeof and allow-list checks per field",
  "admin/settings/general/route.ts POST": "typeof check per field",
  "admin/settings/notifications/route.ts POST": "typeof check per field",
  "admin/users/[id]/permissions/route.ts PATCH": "uses booleans only",
  "auth/callback/saml/route.ts POST":
    "the form field is a signed SAML assertion that is verified",
  "auth/forgot-password/route.ts POST": "one value, typeof string",
  "auth/reset-password/route.ts POST": "typeof checks, token as a string",
  "billing/webhook/route.ts POST": "raw text with a verified Stripe signature",
  "dashboard/widgets/route.ts POST": "one value, allow-list",
  "notifications/[id]/route.ts PATCH": "one value, typeof boolean",
  "procurement/requests/[id]/approve/route.ts POST": "one value, typeof string",
  "procurement/requests/[id]/reject/route.ts POST": "one value, typeof string",
  "team/invite/route.ts POST": "typeof check, role looked up by string id",
  "userAssets/update/route.ts PUT": "two ids, typeof string",
};

const READS_BODY = /\.(json|formData|text|arrayBuffer|blob)\(\)|readJsonBody\(/;
// JSON.parse and Date.parse check nothing.
const USES_SCHEMA = /validateBody\(|safeParse\(|(?<!JSON)(?<!Date)\.parse\(/;
/** Start of a top-level function; a handler and its helpers are separate. */
const FUNCTION_START = /^(?=(?:export )?(?:async )?function |export const )/m;

function uncheckedHandlers(): string[] {
  const routes = readdirSync(API_DIR, { recursive: true, encoding: "utf8" })
    .map((file) => file.split(path.sep).join("/"))
    .filter((file) => file.endsWith("/route.ts"));

  return routes.flatMap((file) =>
    readFileSync(path.join(API_DIR, file), "utf8")
      .split(FUNCTION_START)
      .filter((code) => READS_BODY.test(code) && !USES_SCHEMA.test(code))
      .map((code) => `${file} ${code.match(/(?:function|const) (\w+)/)?.[1]}`),
  );
}

describe("request bodies", () => {
  it("pass through a schema in every route handler that reads one", () => {
    expect(uncheckedHandlers().sort()).toEqual(
      Object.keys(HAND_CHECKED).sort(),
    );
  });
});
