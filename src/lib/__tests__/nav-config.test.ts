import { describe, it, expect } from "vitest";
import {
  navSections,
  primaryNavItems,
  quickCreateEntries,
  filterNavItemsForUser,
  filterQuickCreateForUser,
  filterSectionsForUser,
  isActivePath,
  type NavAccess,
} from "@/lib/nav-config";
import { GATED_FEATURES, type GatedFeature } from "@/lib/entitlements-shared";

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

function access(
  isAdmin: boolean,
  permissions: string[],
  features: readonly GatedFeature[] = GATED_FEATURES,
): NavAccess {
  return {
    isAdmin,
    permissions: new Set(permissions),
    features: new Set(features),
  };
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

describe("navigation follows entitlements", () => {
  it("marks only TCO Analysis with its feature", () => {
    // Procurement and Workflows stay in the navigation without their feature:
    // their pages keep stored records readable and deactivatable.
    const features = Object.fromEntries(
      navSections.flatMap((section) =>
        section.items.map((item) => [item.href, item.feature]),
      ),
    );
    expect(features["/tco"]).toBe("tco_dashboard");
    expect(features["/procurement"]).toBeUndefined();
    expect(features["/admin/workflows"]).toBeUndefined();
    expect(features["/reports"]).toBeUndefined();
  });

  it("hides a gated entry from an admin whose organization lacks the feature", () => {
    const visible = labels(access(true, [], []));
    expect(visible).not.toContain("TCO Analysis");
    expect(visible).toContain("Procurement");
    expect(visible).toContain("Workflows");
    expect(visible).toContain("Admin Settings");
  });

  it("shows a gated entry once its feature is present", () => {
    expect(labels(access(true, [], ["tco_dashboard"]))).toContain(
      "TCO Analysis",
    );
  });

  it("shows every gated entry to an admin with every feature", () => {
    const visible = labels(access(true, []));
    for (const label of ["Procurement", "TCO Analysis", "Workflows"]) {
      expect(visible).toContain(label);
    }
  });
});

describe("ticket pages in the navigation", () => {
  const hrefs = (isAdmin: boolean) =>
    filterSectionsForUser(navSections, {
      isAdmin,
      permissions: new Set<string>(),
      features: new Set<GatedFeature>(),
    }).flatMap((section) => section.items.map((item) => item.href));

  it("leads everyone to their own tickets", () => {
    expect(hrefs(false)).toContain("/user/tickets");
    expect(hrefs(false)).not.toContain("/tickets");
  });

  it("offers Ticket Management to admins only", () => {
    expect(hrefs(true)).toContain("/admin/tickets");
    expect(hrefs(false)).not.toContain("/admin/tickets");
  });

  it("does not mark Users as current on My Tickets", () => {
    expect(isActivePath("/user/tickets", "/user")).toBe(false);
    expect(isActivePath("/user/abc", "/user")).toBe(true);
    expect(isActivePath("/user/tickets", "/user/tickets")).toBe(true);
  });
});
