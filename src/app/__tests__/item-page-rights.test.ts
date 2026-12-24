import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ReactElement, ReactNode } from "react";

/**
 * The asset, accessory, licence and consumable pages offer each action by the
 * permission the matching API route checks. Each page runs for real (with the
 * real page guard); the data and the client components are stubbed.
 */

const state = vi.hoisted(() => ({
  isAdmin: false,
  permissions: [] as string[],
}));

const stubs = vi.hoisted(() => {
  const stub = (name: string) => {
    const component = { [name]: () => null }[name];
    return { default: component };
  };
  return { stub };
});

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
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/lib/auth", () => ({
  auth: {
    api: { getSession: vi.fn(async () => ({ user: { id: "viewer-1" } })) },
  },
}));
vi.mock("@/components/Breadcrumb", () => ({ default: () => null }));

vi.mock("@/app/assets/ui/AssetsTableClient", () =>
  stubs.stub("AssetsTableClient"),
);
vi.mock("@/ui/accessories/AccessoriesTable", () =>
  stubs.stub("AccessoriesTable"),
);
vi.mock("@/ui/licences/LicencesTable", () => stubs.stub("LicencesTable"));
vi.mock("@/ui/consumables/ConsumablesTable", () =>
  stubs.stub("ConsumablesTable"),
);
vi.mock("@/app/assets/[id]/ui/AssetDetailHeader", () =>
  stubs.stub("AssetDetailHeader"),
);
vi.mock("@/app/assets/[id]/ui/AssetLifecycle", () =>
  stubs.stub("AssetLifecycle"),
);
vi.mock("@/app/assets/[id]/ui/AssetReservations", () =>
  stubs.stub("AssetReservations"),
);
vi.mock("@/app/assets/[id]/ui/AssetTransfers", () =>
  stubs.stub("AssetTransfers"),
);
vi.mock("@/app/assets/[id]/ui/AssetCheckoutHistory", () =>
  stubs.stub("AssetCheckoutHistory"),
);
vi.mock("@/components/AssetAttachments", () => stubs.stub("AssetAttachments"));
vi.mock("@/components/EntityAttachments", () =>
  stubs.stub("EntityAttachments"),
);
vi.mock("@/components/HistoryTimeline", () => stubs.stub("HistoryTimeline"));
vi.mock("@/app/consumables/[id]/ui/ConsumableDetailClient", () =>
  stubs.stub("ConsumableDetailClient"),
);

vi.mock("@/app/kits/[id]/ui/KitCheckoutButton", () =>
  stubs.stub("KitCheckoutButton"),
);

vi.mock("@/lib/data", () => {
  const none = async () => [];
  const people = [
    { userid: "user-2", firstname: "Ada", lastname: "Byron", isActive: true },
    { userid: "user-3", firstname: "Old", lastname: "Hand", isActive: false },
  ];
  return {
    getAssets: vi.fn(none),
    getAccessories: vi.fn(none),
    getLicences: vi.fn(none),
    getConsumables: vi.fn(none),
    getUsers: vi.fn(async () => people),
    getUserOptions: vi.fn(none),
    getStatus: vi.fn(none),
    getLocation: vi.fn(none),
    getLocationById: vi.fn(async () => null),
    getManufacturers: vi.fn(none),
    getModel: vi.fn(none),
    getSuppliers: vi.fn(none),
    getCategories: vi.fn(none),
    getAccessoryCategories: vi.fn(none),
    getConsumableCategories: vi.fn(none),
    getLicenceCategories: vi.fn(none),
    getUserAssets: vi.fn(none),
    getUserAccessoires: vi.fn(none),
    getEntityHistory: vi.fn(none),
    getAssetById: vi.fn(async (id: string) => ({
      assetid: id,
      assetname: "Laptop",
    })),
    getAccessoryById: vi.fn(async (id: string) => ({
      accessorieid: id,
      accessoriename: "Mouse",
    })),
    getLicenceById: vi.fn(async (id: string) => ({
      licenceid: id,
      licencekey: null,
    })),
    getKitById: vi.fn(async (id: string) => ({
      id,
      name: "Starter",
      isActive: true,
      items: [
        {
          id: "line-1",
          entityType: "accessory",
          quantity: 1,
          name: "Mouse (M-1)",
          href: "/accessories/x-1",
        },
        {
          id: "line-2",
          entityType: "component",
          quantity: 1,
          name: null,
          href: null,
        },
      ],
    })),
    getConsumableById: vi.fn(async (id: string) => ({
      consumableid: id,
      consumablename: "Toner",
      quantity: 2,
      minQuantity: 0,
    })),
  };
});

vi.mock("@/lib/prisma", () => {
  const none = async () => [];
  const nothing = async () => null;
  return {
    default: {
      itemRequest: { findMany: vi.fn(none) },
      licenceSeatAssignment: { findMany: vi.fn(none) },
      depreciation_settings: { findUnique: vi.fn(nothing) },
      maintenance_schedules: { findMany: vi.fn(none) },
      custom_field_definitions: { findMany: vi.fn(none) },
      custom_field_values: { findMany: vi.fn(none) },
      asset_attachments: { findFirst: vi.fn(nothing) },
      accessory_attachments: { findFirst: vi.fn(nothing) },
      stockAlert: { findUnique: vi.fn(nothing) },
      consumable_checkouts: { findMany: vi.fn(none) },
    },
  };
});

import KitPage from "@/app/kits/[id]/page";
import AssetsPage from "@/app/assets/page";
import AssetPage from "@/app/assets/[id]/page";
import AccessoriesPage from "@/app/accessories/page";
import AccessoryPage from "@/app/accessories/[id]/page";
import LicencesPage from "@/app/licences/page";
import LicencePage from "@/app/licences/[id]/page";
import ConsumablesPage from "@/app/consumables/page";
import ConsumablePage from "@/app/consumables/[id]/page";

const params = (id: string) => ({ params: Promise.resolve({ id }) });

function elements(tree: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(tree)) return tree.flatMap(elements);
  if (!tree || typeof tree !== "object" || !("props" in tree)) return [];
  const element = tree as ReactElement<Record<string, unknown>>;
  return [element, ...elements(element.props.children as ReactNode)];
}

const find = (tree: ReactNode, name: string) =>
  elements(tree).find(
    (element) =>
      typeof element.type === "function" && element.type.name === name,
  );

function propsOf(tree: ReactNode, name: string) {
  const element = find(tree, name);
  if (!element) throw new Error(`${name} is not rendered`);
  return element.props;
}

const links = (tree: ReactNode) =>
  elements(tree).map((element) => element.props.href);

function viewer(permissions: string[], isAdmin = false) {
  state.permissions = permissions;
  state.isAdmin = isAdmin;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe.each([
  ["asset", AssetsPage, "AssetsTableClient"],
  ["accessory", AccessoriesPage, "AccessoriesTable"],
  ["license", LicencesPage, "LicencesTable"],
  ["consumable", ConsumablesPage, "ConsumablesTable"],
])("%s list actions", (entity, page, table) => {
  it.each([
    ["view", false, false, false],
    ["create", true, false, false],
    ["edit", false, true, false],
    ["delete", false, false, true],
  ])("with %s", async (right, canCreate, canEdit, canDelete) => {
    viewer([`${entity}:view`, `${entity}:${right}`]);

    expect(propsOf(await page(), table)).toMatchObject({
      isAdmin: false,
      canCreate,
      canEdit,
      canDelete,
    });
  });
});

describe("asset page", () => {
  it("offers a viewer no change", async () => {
    viewer(["asset:view"]);

    const tree = await AssetPage(params("a-1"));

    expect(propsOf(tree, "AssetDetailHeader")).toMatchObject({
      isAdmin: false,
      canEdit: false,
      canCreate: false,
    });
    expect(propsOf(tree, "AssetLifecycle").canEdit).toBe(false);
    expect(find(tree, "AssetCheckoutHistory")).toBeUndefined();
    expect(find(tree, "AssetAttachments")).toBeUndefined();
    expect(find(tree, "AssetTransfers")).toBeUndefined();
  });

  it("offers editing and files with asset:edit", async () => {
    viewer(["asset:view", "asset:edit"]);

    const tree = await AssetPage(params("a-1"));

    expect(propsOf(tree, "AssetDetailHeader").canEdit).toBe(true);
    expect(propsOf(tree, "AssetLifecycle").canEdit).toBe(true);
    expect(find(tree, "AssetAttachments")).toBeDefined();
    // Transfers are an administrator's action.
    expect(find(tree, "AssetTransfers")).toBeUndefined();
  });

  it("offers check-out with asset:assign, to active people by name", async () => {
    viewer(["asset:view", "asset:assign"]);

    const tree = await AssetPage(params("a-1"));

    expect(propsOf(tree, "AssetCheckoutHistory").users).toEqual([
      { userid: "user-2", firstname: "Ada", lastname: "Byron" },
    ]);
  });
});

describe.each([
  ["accessory", AccessoryPage, "/accessories/x-1/edit"],
  ["license", LicencePage, "/licences/x-1/edit"],
  ["consumable", ConsumablePage, "/consumables/x-1/edit"],
])("%s page", (entity, page, editHref) => {
  it.each([
    ["view", false],
    ["edit", true],
  ])("links to editing with %s: %s", async (right, shown) => {
    viewer([`${entity}:view`, `${entity}:${right}`]);

    expect(links(await page(params("x-1"))).includes(editHref)).toBe(shown);
  });
});

describe("consumable page actions", () => {
  it.each([
    [["consumable:view"], false, false, false],
    [["consumable:view", "consumable:edit"], false, true, false],
    [["consumable:view"], true, true, true],
  ])("for %s, admin %s", async (rights, isAdmin, canEdit, canSetAlert) => {
    viewer(rights, isAdmin);
    if (isAdmin) viewer([...rights, "consumable:edit"], true);

    const tree = await ConsumablePage(params("x-1"));

    expect(propsOf(tree, "ConsumableDetailClient")).toMatchObject({
      canEdit,
      canSetAlert,
    });
  });
});

/** The text the tree renders itself (component internals stay closed). */
const textOf = (tree: ReactNode): string => {
  if (typeof tree === "string" || typeof tree === "number") return `${tree}`;
  if (Array.isArray(tree)) return tree.map(textOf).join(" ");
  if (!tree || typeof tree !== "object" || !("props" in tree)) return "";
  return textOf(
    (tree as ReactElement<{ children?: ReactNode }>).props.children,
  );
};

describe.each([
  ["accessory", AccessoryPage],
  ["consumable", ConsumablePage],
])("%s photos", (entity, page) => {
  it.each([
    ["view", true],
    ["edit", false],
  ])("with %s are read only: %s", async (right, readOnly) => {
    viewer([`${entity}:view`, `${entity}:${right}`]);

    expect(
      propsOf(await page(params("x-1")), "EntityAttachments"),
    ).toMatchObject({ readOnly });
  });
});

describe("kit page", () => {
  it("names its items, links to them and says when one is gone", async () => {
    viewer(["kit:view"]);

    const tree = await KitPage(params("k-1"));

    expect(textOf(tree)).toContain("Mouse (M-1)");
    expect(textOf(tree)).toContain("Deleted item");
    expect(links(tree)).toContain("/accessories/x-1");
  });

  it.each([
    [["kit:view"], false],
    [["kit:view", "kit:checkout"], true],
  ])("offers the check-out for %s: %s", async (rights, shown) => {
    viewer(rights);

    const tree = await KitPage(params("k-1"));

    expect(find(tree, "KitCheckoutButton") !== undefined).toBe(shown);
  });
});
