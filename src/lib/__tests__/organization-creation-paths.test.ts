import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

/**
 * Every organization row is inserted by createOrganization
 * (src/lib/organizations.ts), which stores the right entitlements. Routes
 * create organizations through createOrganizationWithFirstAdmin or call
 * createOrganization themselves, and then announce the organization to the
 * control plane (org.created) after their transaction. This scan fails when a
 * new code path inserts an organization row directly, or when a route that
 * creates organizations forgets the announcement or the duration budget its
 * delivery needs (3 attempts of 5 s plus pauses, up to 16.5 s).
 */

const SRC_DIR = path.resolve(__dirname, "../..");
const HELPER = path.join(SRC_DIR, "lib", "organizations.ts");
const FIRST_ADMIN_HELPER = path.join(
  SRC_DIR,
  "lib",
  "organization-creation.ts",
);

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    if (entry === "__tests__" || entry === "__mocks__") return [];
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.tsx?$/.test(entry) ? [full] : [];
  });
}

const files = sourceFiles(SRC_DIR).map((full) => ({
  full,
  rel: path.relative(SRC_DIR, full).split(path.sep).join("/"),
  source: readFileSync(full, "utf8"),
}));

const DIRECT_INSERT = /\.organization\.create(?:Many)?\s*\(/;
const CREATE_CALL = /\bcreateOrganization(?:WithFirstAdmin)?\s*\(/;

const routeCreators = files.filter(
  (file) =>
    file.full !== HELPER &&
    file.full !== FIRST_ADMIN_HELPER &&
    CREATE_CALL.test(file.source),
);

describe("organization creation paths", () => {
  it("inserts organization rows only inside createOrganization", () => {
    const offenders = files
      .filter((file) => file.full !== HELPER && DIRECT_INSERT.test(file.source))
      .map((file) => file.rel);

    expect(offenders).toEqual([]);
  });

  it("still finds the insert inside the helper, so the scan is not vacuous", () => {
    const helper = files.find((file) => file.full === HELPER);

    expect(helper?.source).toMatch(DIRECT_INSERT);
  });

  it("finds the known creators", () => {
    expect(routeCreators.map((file) => file.rel)).toEqual(
      expect.arrayContaining([
        "app/api/auth/register/route.ts",
        "app/api/organizations/route.ts",
        "app/api/setup/route.ts",
      ]),
    );
  });

  it("announces every organization, within a duration budget", () => {
    const helper = files.find((file) => file.full === FIRST_ADMIN_HELPER);
    expect(helper?.source).toMatch(/\bnotifyOrgCreated\s*\(/);

    for (const file of routeCreators) {
      // The first-admin helper announces on its own.
      if (!/\bcreateOrganizationWithFirstAdmin\s*\(/.test(file.source)) {
        expect(file.source, `${file.rel} must call notifyOrgCreated(`).toMatch(
          /\bnotifyOrgCreated\s*\(/,
        );
      }
      expect(
        file.source,
        `${file.rel} must export maxDuration (the delivery takes up to 16.5 s)`,
      ).toMatch(/export const maxDuration\s*=\s*\d+/);
    }
  });
});
