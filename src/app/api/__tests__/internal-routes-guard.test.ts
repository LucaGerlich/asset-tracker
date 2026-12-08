// src/app/api/__tests__/internal-routes-guard.test.ts
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

const API_DIR = path.resolve(__dirname, "..");
const INTERNAL_DIR = path.join(API_DIR, "internal");
const CONTROL_PLANE_AUTH = path.resolve(
  API_DIR,
  "../../lib/control-plane/auth.ts",
);

/** Every exported HTTP method handler, whatever the method. */
const HTTP_HANDLER =
  /export\s+(?:async\s+)?(?:function\s+|const\s+)(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)\b/g;

/** Anything that would authenticate a caller another way, or read the body. */
const BEFORE_THE_GUARD =
  /await\s+params|prisma\.|\.json\(\)|searchParams|req\.url|headers\(\)/;

/** Session, API key and cron authentication must never reach the internal API. */
const OTHER_AUTH =
  /\b(getAuthUser|requireApiAuth|requireApiAdmin|requireSuperAdmin|requirePermission|isValidCronAuth|CRON_SECRET|cookies)\b/;

function routeFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (name === "__tests__") return [];
    if (statSync(full).isDirectory()) return routeFiles(full);
    return name === "route.ts" ? [full] : [];
  });
}

/** Source code without comments, so a comment cannot satisfy or break a check. */
function readCode(file: string): string {
  return readFileSync(file, "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/.*$/gm, "");
}

const files = routeFiles(INTERNAL_DIR).map((full) => ({
  rel: path.relative(API_DIR, full),
  src: readCode(full),
}));

/** The source of each handler: from its export up to the next export. */
function handlerSources(src: string): string[] {
  const starts = [...src.matchAll(HTTP_HANDLER)].map((m) => m.index ?? 0);
  return starts.map((start, i) =>
    src.slice(start, starts[i + 1] ?? src.length),
  );
}

describe("internal API routes", () => {
  it("finds the internal routes", () => {
    expect(files.length).toBeGreaterThan(0);
    expect(files.map((f) => f.rel).sort()).toEqual(
      expect.arrayContaining([
        "internal/orgs/[id]/entitlements/route.ts",
        "internal/orgs/[id]/route.ts",
        "internal/orgs/[id]/status/route.ts",
        "internal/orgs/route.ts",
      ]),
    );
  });

  it("exports its handlers as declarations, so this test sees all of them", () => {
    const offenders = files
      .filter(
        (f) => /export\s*\{/.test(f.src) || /export\s+default/.test(f.src),
      )
      .map((f) => f.rel);
    expect(offenders).toEqual([]);
  });

  it("calls requireControlPlane in every exported handler", () => {
    const offenders = files
      .filter((f) => {
        const handlers = handlerSources(f.src);
        return (
          handlers.length === 0 ||
          handlers.some((source) => !source.includes("requireControlPlane("))
        );
      })
      .map((f) => f.rel);
    expect(offenders).toEqual([]);
  });

  it("calls requireControlPlane before anything else in each handler", () => {
    const offenders = files
      .filter((f) =>
        handlerSources(f.src).some((source) => {
          const guard = source.indexOf("requireControlPlane(");
          const other = source.search(BEFORE_THE_GUARD);
          return guard === -1 || (other !== -1 && other < guard);
        }),
      )
      .map((f) => f.rel);
    expect(offenders).toEqual([]);
  });

  it("returns the guard's response unchanged", () => {
    const offenders = files
      .filter((f) => !f.src.includes("if (denied) return denied;"))
      .map((f) => f.rel);
    expect(offenders).toEqual([]);
  });

  it("uses no other authentication", () => {
    const offenders = files
      .filter((f) => OTHER_AUTH.test(f.src))
      .map((f) => f.rel);
    expect(offenders).toEqual([]);
  });
});

describe("requireControlPlane", () => {
  it("never consults CRON_SECRET, the cron helper or cookies", () => {
    const src = readCode(CONTROL_PLANE_AUTH);
    expect(src).not.toMatch(/CRON_SECRET|cron-auth|isValidCronAuth|cookie/i);
  });
});
