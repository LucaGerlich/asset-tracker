import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ReactElement, ReactNode } from "react";

/**
 * Server pages hand their client components one boolean per action, derived
 * from the permission the matching API route checks. Each page runs for real
 * (with the real page guard); only the data and the client components are
 * stubbed, and the props they receive are read from the returned elements.
 */

const state = vi.hoisted(() => ({
  isAdmin: false,
  permissions: [] as string[],
}));

vi.mock("@/lib/organization-context", () => ({
  getOrganizationContext: vi.fn(async () => ({
    userId: "viewer-1",
    isAdmin: state.isAdmin,
    permissions: new Set(state.permissions),
    organization: { id: "org-1" },
    entitlements: { features: [], maxAssets: null, maxUsers: null },
  })),
}));

vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  },
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

vi.mock("@/components/Breadcrumb", () => ({ default: () => null }));

vi.mock("@/app/approvals/ui/ApprovalsPageClient", () => ({
  default: function ApprovalsPageClient() {
    return null;
  },
}));

vi.mock("@/app/reservations/data", () => ({
  getReservations: vi.fn(async () => []),
}));

vi.mock("@/app/user/[id]/ui/UserResources", () => ({
  default: function UserResources() {
    return null;
  },
}));

const stubs = vi.hoisted(() => {
  const stub = (name: string) => {
    const component = { [name]: () => null }[name];
    return { default: component };
  };
  return { stub };
});

vi.mock("@/lib/auth", () => ({
  auth: {
    api: { getSession: vi.fn(async () => ({ user: { id: "viewer-1" } })) },
  },
}));
vi.mock("@/app/assets/ui/AssetsTableClient", () =>
  stubs.stub("AssetsTableClient"),
);
vi.mock("@/app/maintenance/ui/MaintenancePageClient", () =>
  stubs.stub("MaintenancePageClient"),
);
vi.mock("@/app/components/ui/ComponentsTable", () =>
  stubs.stub("ComponentsTable"),
);
vi.mock("@/app/components/[id]/ui/ComponentDetailClient", () =>
  stubs.stub("ComponentDetailClient"),
);
vi.mock("@/app/kits/ui/KitsTable", () => stubs.stub("KitsTable"));
vi.mock("@/app/audits/ui/AuditCampaignsTable", () =>
  stubs.stub("AuditCampaignsTable"),
);
vi.mock("@/app/audits/[id]/ui/AuditCampaignActions", () =>
  stubs.stub("AuditCampaignActions"),
);

vi.mock("@/app/assets/[id]/ui/AssetReservations", () => ({
  default: function AssetReservations() {
    return null;
  },
}));

vi.mock("@/lib/data", () => ({
  getAssetById: vi.fn(async (id: string) => ({
    assetid: id,
    assetname: "Laptop",
  })),
  getLocationById: vi.fn(async () => null),
  getComponents: vi.fn(async () => []),
  getUserOptions: vi.fn(async () => [
    { userid: "user-2", firstname: "Ada", lastname: "Byron" },
  ]),
  getLocation: vi.fn(async () => []),
  getUsers: vi.fn(async () => []),
  getModel: vi.fn(async () => []),
  getCategories: vi.fn(async () => []),
  getComponentCategories: vi.fn(async () => []),
  getManufacturers: vi.fn(async () => []),
  getSuppliers: vi.fn(async () => []),
  getAssetOptions: vi.fn(async () => []),
  getEntityHistory: vi.fn(async () => []),
  getHistory: vi.fn(async () => []),
  getComponentById: vi.fn(async (id: string) => ({
    id,
    name: "RAM",
    totalQuantity: 1,
    remainingQuantity: 1,
    minQuantity: 0,
    checkouts: [],
  })),
  getKits: vi.fn(async () => []),
  getKitById: vi.fn(async (id: string) => ({
    id,
    name: "Starter",
    isActive: true,
    items: [],
  })),
  getAuditCampaigns: vi.fn(async () => []),
  getAuditCampaignById: vi.fn(async (id: string) => ({
    id,
    name: "Yearly",
    status: "active",
    creator: { firstname: "Ada", lastname: "Byron" },
    entries: [],
  })),
  getUserById: vi.fn(async (id: string) => ({
    userid: id,
    firstname: "Ada",
    lastname: "Byron",
  })),
  getUserAssets: vi.fn(async () => []),
  getAssets: vi.fn(async () => []),
  getStatus: vi.fn(async () => []),
  getAccessories: vi.fn(async () => []),
  getUserAccessoires: vi.fn(async () => []),
  getLicences: vi.fn(async () => []),
}));

vi.mock("@/lib/prisma", () => ({
  default: {
    userRole: { findMany: vi.fn(async () => []) },
    maintenance_schedules: { findMany: vi.fn(async () => []) },
    custom_field_definitions: { findMany: vi.fn(async () => []) },
    custom_field_values: { findMany: vi.fn(async () => []) },
    asset_attachments: { findFirst: vi.fn(async () => null) },
    component_attachments: { findFirst: vi.fn(async () => null) },
    itemRequest: { findMany: vi.fn(async () => []) },
    assetCheckout: { findMany: vi.fn(async () => []) },
    licenceSeatAssignment: { findMany: vi.fn(async () => []) },
    audit_logs: { findMany: vi.fn(async () => []) },
  },
}));

import ApprovalsPage from "@/app/approvals/page";
import ReservationsPage from "@/app/reservations/page";
import { getReservations } from "@/app/reservations/data";
import AssetsPage from "@/app/assets/page";
import AssetPage from "@/app/assets/[id]/page";
import { getAccessories, getLicences } from "@/lib/data";
import MaintenancePage from "@/app/maintenance/page";
import UserPage from "@/app/user/[id]/page";
import ComponentsPage from "@/app/components/page";
import ComponentPage from "@/app/components/[id]/page";
import KitsPage from "@/app/kits/page";
import KitPage from "@/app/kits/[id]/page";
import AuditsPage from "@/app/audits/page";
import AuditPage from "@/app/audits/[id]/page";

const params = (id: string) => ({ params: Promise.resolve({ id }) });

/** Every link target the returned tree renders. */
function linksOf(tree: ReactNode): string[] {
  if (Array.isArray(tree)) return tree.flatMap(linksOf);
  if (!tree || typeof tree !== "object" || !("props" in tree)) return [];
  const { href, children } = (tree as ReactElement).props as {
    href?: unknown;
    children?: ReactNode;
  };
  return [...(typeof href === "string" ? [href] : []), ...linksOf(children)];
}

/** Props of the first element rendered by the named component. */
function propsOf(tree: ReactNode, name: string): Record<string, unknown> {
  const queue: ReactNode[] = [tree];
  while (queue.length > 0) {
    const node = queue.shift();
    if (Array.isArray(node)) {
      queue.push(...node);
      continue;
    }
    if (!node || typeof node !== "object" || !("props" in node)) continue;
    const element = node as ReactElement<{ children?: ReactNode }>;
    if (typeof element.type === "function" && element.type.name === name) {
      return element.props as Record<string, unknown>;
    }
    queue.push(element.props.children);
  }
  throw new Error(`${name} is not rendered`);
}

function viewer(permissions: string[], isAdmin = false) {
  state.permissions = permissions;
  state.isAdmin = isAdmin;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("approvals page", () => {
  it("lets a role with the approval permission decide, per item type it may hand out", async () => {
    viewer([
      "reservation:view",
      "reservation:approve",
      "asset:assign",
      "license:assign",
      "accessory:edit",
    ]);

    const props = propsOf(await ApprovalsPage(), "ApprovalsPageClient");

    expect(props.canDecide).toBe(true);
    expect(props.handOutTypes).toEqual(["asset", "licence", "accessory"]);
  });

  it("offers no decision without the approval permission", async () => {
    viewer(["reservation:view", "asset:assign"]);

    const props = propsOf(await ApprovalsPage(), "ApprovalsPageClient");

    expect(props.canDecide).toBe(false);
  });
});

describe("reservations page", () => {
  it.each([
    [true, ["reservation:view", "reservation:approve"]],
    [false, ["reservation:view"]],
  ])("shows everyone's reservations: %s", async (canApprove, permissions) => {
    viewer(permissions);

    await ReservationsPage();

    expect(getReservations).toHaveBeenCalledWith({
      userId: "viewer-1",
      canApprove,
      organizationId: "org-1",
    });
  });
});

describe("asset page", () => {
  it.each([
    [["asset:view"], false],
    [["asset:view", "reservation:create"], true],
  ])("offers a reservation for %s", async (rights, canReserve) => {
    viewer(rights);

    const tree = await AssetPage(params("a-1"));

    expect(propsOf(tree, "AssetReservations").canReserve).toBe(canReserve);
  });
});

describe("user page", () => {
  it("offers no assignment or profile action to a view-only role", async () => {
    vi.mocked(getAccessories).mockResolvedValueOnce([
      { accessorieid: "acc-1", purchaseprice: null },
    ] as never);
    vi.mocked(getLicences).mockResolvedValueOnce([
      { licenceid: "lic-1", licencekey: null, purchaseprice: null },
    ] as never);
    viewer(["user:view"]);

    const tree = await UserPage(params("user-2"));

    expect(propsOf(tree, "UserResources")).toMatchObject({
      canAssignAccessories: false,
      canAssignLicences: false,
      allAccessories: [],
      allLicences: [],
    });
    expect(linksOf(tree)).not.toContain("/user/user-2/edit");
    expect(linksOf(tree)).not.toContain("/user/user-2/settings");
  });

  it("offers licence actions with license:assign", async () => {
    viewer(["user:view", "license:assign"]);

    const tree = await UserPage(params("user-2"));

    expect(propsOf(tree, "UserResources")).toMatchObject({
      canAssignAccessories: false,
      canAssignLicences: true,
    });
  });

  it.each([
    ["their own profile", "viewer-1", false, true],
    // Settings are personal: there is nothing on another user's page.
    ["an administrator", "user-2", true, false],
  ])("offers editing on %s", async (_name, id, isAdmin, offersSettings) => {
    viewer(["user:view"], isAdmin);

    const tree = await UserPage(params(id));

    expect(linksOf(tree)).toContain(`/user/${id}/edit`);
    expect(linksOf(tree).includes(`/user/${id}/settings`)).toBe(offersSettings);
  });
});

/** The list pages' create link, by target. */
const creates = (tree: ReactNode, href: string) => linksOf(tree).includes(href);

describe("component pages", () => {
  it.each([
    [["component:view"], false, false, false],
    [["component:view", "component:create"], true, false, false],
    [["component:view", "component:edit"], false, true, false],
    [["component:view", "component:delete"], false, false, true],
  ])("list actions for %s", async (rights, canCreate, canEdit, canDelete) => {
    viewer(rights);

    const props = propsOf(await ComponentsPage(), "ComponentsTable");

    expect(props).toMatchObject({ canCreate, canEdit, canDelete });
  });

  it.each([
    [["component:view"], false],
    [["component:view", "component:edit"], true],
  ])("detail actions for %s", async (rights, canEdit) => {
    viewer(rights);

    const tree = await ComponentPage(params("c-1"));

    expect(propsOf(tree, "ComponentDetailClient").canEdit).toBe(canEdit);
    expect(linksOf(tree).includes("/components/c-1/edit")).toBe(canEdit);
  });
});

describe("kit pages", () => {
  it("offers a view-only role neither create nor delete nor edit", async () => {
    viewer(["kit:view"]);

    const list = await KitsPage();
    expect(creates(list, "/kits/create")).toBe(false);
    expect(propsOf(list, "KitsTable")).toMatchObject({
      canCreate: false,
      canDelete: false,
    });
    expect(linksOf(await KitPage(params("k-1")))).not.toContain(
      "/kits/k-1/edit",
    );
  });

  it("offers each action with its own permission", async () => {
    viewer(["kit:view", "kit:create", "kit:delete", "kit:edit"]);

    const list = await KitsPage();
    expect(creates(list, "/kits/create")).toBe(true);
    expect(propsOf(list, "KitsTable")).toMatchObject({
      canCreate: true,
      canDelete: true,
    });
    expect(linksOf(await KitPage(params("k-1")))).toContain("/kits/k-1/edit");
  });
});

describe("audit pages", () => {
  it.each([
    [["audit_campaign:view"], false, false, false],
    [["audit_campaign:view", "audit_campaign:create"], true, false, false],
    [["audit_campaign:view", "audit_campaign:edit"], false, true, false],
    [["audit_campaign:view", "audit_campaign:scan"], false, false, true],
  ])("actions for %s", async (rights, canCreate, canEdit, canScan) => {
    viewer(rights);

    const list = await AuditsPage();
    expect(creates(list, "/audits/create")).toBe(canCreate);
    expect(propsOf(list, "AuditCampaignsTable")).toMatchObject({
      canCreate,
      canDelete: canEdit,
    });
    expect(
      propsOf(await AuditPage(params("a-1")), "AuditCampaignActions"),
    ).toMatchObject({ canEdit, canScan });
  });
});

describe("asset list", () => {
  it.each([
    [["asset:view"], false],
    [["asset:view", "asset:edit"], true],
  ])("offers label printing for %s", async (rights, canPrintLabels) => {
    viewer(rights);

    const props = propsOf(await AssetsPage(), "AssetsTableClient");

    expect(props.canPrintLabels).toBe(canPrintLabels);
  });
});

describe("maintenance page", () => {
  it("hands the assignee names to a role without user:view", async () => {
    viewer(["asset:edit"]);

    const props = propsOf(await MaintenancePage(), "MaintenancePageClient");

    expect(props.users).toEqual([
      { userid: "user-2", firstname: "Ada", lastname: "Byron" },
    ]);
  });
});
