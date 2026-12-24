import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// This test asserts on source text only: a page that loads its data through a
// child component, or a page missing from the table below, is not caught.
// No test in this repo renders a page.tsx, so the wiring is asserted on the
// source text: the guard must run before the first data load.
type Row = { file: string; guard: string };

function permission(file: string, name: string): Row {
  return {
    file: `src/app/${file}/page.tsx`,
    guard: `requirePageAccess({ permission: "${name}" })`,
  };
}

function adminOnly(file: string): Row {
  return {
    file: `src/app/${file}/page.tsx`,
    guard: "requirePageAccess({})",
  };
}

function loginOnly(file: string): Row {
  return { file: `src/app/${file}/page.tsx`, guard: "requireAuth()" };
}

const entities = [
  { dir: "assets", name: "asset" },
  { dir: "accessories", name: "accessory" },
  { dir: "components", name: "component" },
  { dir: "consumables", name: "consumable" },
  { dir: "licences", name: "license" },
  { dir: "kits", name: "kit" },
];

const adminOnlyLookups = [
  "accessoryCategories",
  "assetCategories",
  "consumableCategories",
  "licenceCategories",
  "locations",
  "manufacturers",
  "models",
  "suppliers",
  "statusTypes",
];

const pages: Row[] = [
  {
    file: "src/app/user/[id]/page.tsx",
    guard: `requirePageAccess({
    permission: "user:view",
    selfId: params.id,
  })`,
  },
  {
    file: "src/app/user/[id]/edit/page.tsx",
    guard: "requirePageAccess({ selfId: params.id })",
  },
  permission("audits/[id]", "audit_campaign:view"),
  permission("audits/[id]/scan", "audit_campaign:scan"),
  ...entities.flatMap(({ dir, name }) => [
    permission(`${dir}/[id]`, `${name}:view`),
    permission(`${dir}/create`, `${name}:create`),
    permission(`${dir}/[id]/edit`, `${name}:edit`),
  ]),
  permission("components", "component:view"),
  permission("kits", "kit:view"),
  permission("audits", "audit_campaign:view"),
  permission("audits/create", "audit_campaign:create"),
  permission("import", "import:execute"),
  permission("user/create", "user:create"),
  permission("componentCategories/create", "component:create"),
  permission("componentCategories/[id]/edit", "component:edit"),
  ...adminOnlyLookups.flatMap((dir) => [
    adminOnly(`${dir}/create`),
    adminOnly(`${dir}/[id]/edit`),
  ]),
  permission("maintenance", "asset:edit"),
  permission("approvals", "reservation:view"),
  permission("reservations", "reservation:view"),
  permission("reports", "report:view"),
  permission("procurement", "procurement:view"),
  permission("procurement/[id]", "procurement:view"),
  permission("procurement/orders", "procurement:view"),
  permission("procurement/orders/[id]", "procurement:view"),
  permission("procurement/create", "procurement:create"),
  permission("admin/audit-logs", "audit:view"),
  adminOnly("duplicates"),
  adminOnly("tco"),
  adminOnly("admin/workflows"),
  adminOnly("admin/settings"),
  loginOnly("scanner"),
  loginOnly("api-docs"),
];

// First call that loads data: a get…( or load…( function, or prisma access.
const dataLoad = /\b(?:get|load)[A-Z]\w*\(|\bprisma\./;

function readPageBody(file: string): string {
  const source = readFileSync(join(process.cwd(), file), "utf8");
  const start = source.indexOf("export default");
  expect(start).toBeGreaterThan(-1);
  return source.slice(start);
}

describe("page permission wiring", () => {
  for (const { file, guard } of pages) {
    it(`${file} guards before loading data`, () => {
      const body = readPageBody(file);
      const guardIndex = body.indexOf(guard);
      expect(guardIndex).toBeGreaterThan(-1);

      const load = dataLoad.exec(body);
      if (load) {
        expect(guardIndex).toBeLessThan(load.index);
      }
    });
  }

  it("scan page has no generateMetadata that loads the campaign unchecked", () => {
    const source = readFileSync(
      join(process.cwd(), "src/app/audits/[id]/scan/page.tsx"),
      "utf8",
    );
    expect(source).not.toContain("generateMetadata");
  });
});

// Pages that depend on an entitlement: the feature panel renders after the
// guard, the pages that only read stored records stay without a feature check.
const featurePages: Array<{ file: string; feature: string }> = [
  { file: "src/app/tco/page.tsx", feature: "tco_dashboard" },
  { file: "src/app/procurement/create/page.tsx", feature: "procurement" },
];

describe("page feature wiring", () => {
  for (const { file, feature } of featurePages) {
    it(`${file} renders the panel for a missing ${feature}`, () => {
      const body = readPageBody(file);
      expect(body).toContain(`pageFeatureState(ctx, "${feature}")`);
      expect(body).toContain(`<FeatureUnavailable`);
      expect(body.indexOf("requirePageAccess(")).toBeLessThan(
        body.indexOf("pageFeatureState("),
      );
    });
  }

  it("keeps the procurement lists and order views readable without the feature", () => {
    for (const file of [
      "procurement",
      "procurement/[id]",
      "procurement/orders",
      "procurement/orders/[id]",
    ]) {
      const body = readPageBody(`src/app/${file}/page.tsx`);
      expect(body).not.toContain("FeatureUnavailable");
    }
  });
});
