import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

const API_DIR = path.resolve(__dirname, "..");
// Reading and deleting stay open when the feature is revoked; only the
// handlers that create or change procurement records are gated.
const WRITE_HANDLER =
  /export\s+(?:async\s+)?(?:function\s+|const\s+)(POST|PUT|PATCH)\b/g;
const PROCUREMENT_GATE = /requireFeature\(\s*user,\s*"procurement"\s*\)/g;

function routeFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (name === "__tests__") return [];
    if (statSync(full).isDirectory()) return routeFiles(full);
    return name === "route.ts" ? [full] : [];
  });
}

const allRoutes = routeFiles(API_DIR).map((full) => ({
  rel: path.relative(API_DIR, full),
  src: readFileSync(full, "utf8"),
}));

const procurementRoutes = allRoutes.filter((f) =>
  f.rel.startsWith(`procurement${path.sep}`),
);

describe("entitlement gates in routes", () => {
  it("finds the procurement routes", () => {
    expect(procurementRoutes.length).toBeGreaterThan(0);
  });

  it('gates every procurement write handler with requireFeature(user, "procurement")', () => {
    const offenders = procurementRoutes
      .filter(
        (f) =>
          (f.src.match(PROCUREMENT_GATE)?.length ?? 0) !==
          [...f.src.matchAll(WRITE_HANDLER)].length,
      )
      .map((f) => f.rel);

    expect(offenders).toEqual([]);
  });

  it("gates API key creation on api_keys", () => {
    const route = allRoutes.find((f) => f.rel === "admin/api-keys/route.ts");

    expect(route?.src).toMatch(/requireFeature\(\s*user,\s*"api_keys"\s*\)/);
  });

  it("leaves no route on the removed plan guard", () => {
    const offenders = allRoutes
      .filter((f) => f.src.includes("requirePlanFeature"))
      .map((f) => f.rel);

    expect(offenders).toEqual([]);
  });
});
