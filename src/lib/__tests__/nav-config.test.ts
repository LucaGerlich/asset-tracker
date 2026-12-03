import { describe, it, expect } from "vitest";
import {
  navSections,
  primaryNavItems,
  quickCreateEntries,
  filterNavItemsForUser,
  filterQuickCreateForUser,
  filterSectionsForUser,
  type NavAccess,
} from "@/lib/nav-config";

const managerPermissions = [
  "asset:view",
  "asset:create",
  "asset:edit",
  "asset:assign",
  "accessory:view",
  "accessory:create",
  "accessory:edit",
  "license:view",
  "license:assign",
  "consumable:view",
  "component:view",
  "component:create",
  "component:edit",
  "kit:view",
  "kit:checkout",
  "audit_campaign:view",
  "audit_campaign:scan",
  "reservation:view",
  "reservation:approve",
  "report:view",
  "report:export",
];

const standardPermissions = [
  "asset:view",
  "accessory:view",
  "license:view",
  "consumable:view",
  "reservation:view",
  "reservation:create",
];

function access(isAdmin: boolean, permissions: string[]): NavAccess {
  return { isAdmin, permissions: new Set(permissions) };
}

function labels(nav: Parameters<typeof filterSectionsForUser>[1]): string[] {
  return filterSectionsForUser(navSections, nav).flatMap((section) =>
    section.items.map((item) => item.label),
  );
}

describe("filterSectionsForUser", () => {
  it("shows an Asset Manager the entries their permissions allow", () => {
    const visible = labels(access(false, managerPermissions));
    for (const label of [
      "Components",
      "Kits",
      "Audits",
      "Maintenance",
      "Approvals",
      "Reports",
    ]) {
      expect(visible).toContain(label);
    }
    expect(visible).not.toContain("Import");
    expect(visible).not.toContain("Users");
    expect(visible).not.toContain("Audit Logs");
    expect(visible).not.toContain("Admin Settings");
    expect(visible).not.toContain("Procurement");
  });

  it("hides entries a standard user has no permission for", () => {
    const visible = labels(access(false, standardPermissions));
    expect(visible).not.toContain("Users");
    expect(visible).not.toContain("Components");
    expect(visible).not.toContain("Kits");
    expect(visible).not.toContain("Audits");
    expect(visible).not.toContain("Maintenance");
    expect(visible).not.toContain("Reports");
    expect(visible).toContain("Assets");
    expect(visible).toContain("Reservations");
    expect(visible).toContain("Approvals");
  });

  it("hides Reservations from a user without the reservation permission", () => {
    expect(labels(access(false, ["asset:view"]))).not.toContain("Reservations");
  });

  it("shows an admin every entry", () => {
    const all = navSections.flatMap((section) =>
      section.items.map((item) => item.label),
    );
    expect(labels(access(true, []))).toEqual(all);
  });

  it("keeps entries for pages that stay admin-only away from permission holders", () => {
    const visible = labels(access(false, ["user:view", "settings:view"]));
    expect(visible).not.toContain("Users");
    expect(visible).not.toContain("Admin Settings");
    expect(visible).not.toContain("Duplicates");
    expect(visible).not.toContain("TCO Analysis");
    expect(visible).not.toContain("Locations");
  });

  it("drops a section when none of its items is visible", () => {
    const sections = filterSectionsForUser(
      navSections,
      access(false, standardPermissions),
    );
    expect(sections.map((section) => section.title)).not.toContain(
      "Categories",
    );
  });

  it("shows API Docs to every signed-in user", () => {
    expect(labels(access(false, []))).toContain("API Docs");
  });
});

describe("filterNavItemsForUser", () => {
  it("hides Users from the mobile bar for non-admins", () => {
    const visible = filterNavItemsForUser(
      primaryNavItems,
      access(false, managerPermissions),
    ).map((item) => item.label);
    expect(visible).not.toContain("Users");
    expect(visible).toContain("Assets");
  });

  it("shows Users in the mobile bar for admins", () => {
    const visible = filterNavItemsForUser(
      primaryNavItems,
      access(true, []),
    ).map((item) => item.label);
    expect(visible).toContain("Users");
  });
});

describe("filterQuickCreateForUser", () => {
  it("offers each entry the user may create", () => {
    const visible = filterQuickCreateForUser(
      quickCreateEntries,
      access(false, managerPermissions),
    ).map((entry) => entry.label);
    expect(visible).toEqual(["New Asset", "New Accessory"]);
  });

  it("offers nothing without create permissions", () => {
    expect(
      filterQuickCreateForUser(
        quickCreateEntries,
        access(false, standardPermissions),
      ),
    ).toEqual([]);
  });

  it("offers every entry to an admin", () => {
    expect(
      filterQuickCreateForUser(quickCreateEntries, access(true, [])),
    ).toHaveLength(quickCreateEntries.length);
  });
});
