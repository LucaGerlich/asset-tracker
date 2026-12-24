import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ReactElement, ReactNode } from "react";

/**
 * Asset and licence pages hand their client components only the people they
 * show: names, never whole user rows, and for a member without any role only
 * the holders of what is on the page.
 */

const state = vi.hoisted(() => ({
  isAdmin: false,
  permissions: [] as string[],
}));

vi.mock("@/lib/organization-context", () => ({
  getOrganizationContext: vi.fn(async () => ({
    userId: "viewer",
    isAdmin: state.isAdmin,
    permissions: new Set(state.permissions),
    organization: { id: "org-1" },
    entitlements: { features: [], maxAssets: null, maxUsers: null },
  })),
}));

vi.mock("@/lib/auth", () => ({
  auth: { api: { getSession: async () => ({ user: { id: "viewer" } }) } },
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  },
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

const stub = vi.hoisted(() => (name: string) => ({
  default: { [name]: () => null }[name],
}));

vi.mock("@/components/Breadcrumb", () => ({ default: () => null }));
vi.mock("@/app/assets/ui/AssetsTableClient", () => stub("AssetsTableClient"));
vi.mock("@/app/assets/[id]/ui/AssetDetailHeader", () =>
  stub("AssetDetailHeader"),
);
vi.mock("@/app/assets/create/ui/AssetCreateForm", () =>
  stub("AssetCreateForm"),
);
vi.mock("@/app/licences/create/ui/LicenceCreateForm", () =>
  stub("LicenceCreateForm"),
);

vi.mock("@/lib/data", () => {
  const none = async () => [];
  const asset = (assetid: string, statustypeid: string) => ({
    assetid,
    assetname: assetid,
    statustypeid,
  });
  return {
    getAssets: vi.fn(async () => [
      asset("mine", "s-used"),
      asset("free", "s-free"),
      asset("theirs", "s-used"),
    ]),
    getAssetById: vi.fn(async () => asset("theirs", "s-used")),
    getUserAssets: vi.fn(async () => [
      { userid: "viewer", assetid: "mine" },
      { userid: "holder", assetid: "theirs" },
    ]),
    getUserOptions: vi.fn(async () =>
      ["viewer", "holder", "bystander"].map((userid) => ({
        userid,
        firstname: userid,
        lastname: "Person",
        isActive: true,
      })),
    ),
    getStatus: vi.fn(async () => [
      { statustypeid: "s-free", statustypename: "Available" },
      { statustypeid: "s-used", statustypename: "Active" },
    ]),
    getLocation: vi.fn(none),
    getLocationById: vi.fn(async () => null),
    getManufacturers: vi.fn(none),
    getModel: vi.fn(none),
    getSuppliers: vi.fn(none),
    getCategories: vi.fn(none),
    getLicenceCategories: vi.fn(none),
    getEntityHistory: vi.fn(none),
  };
});

vi.mock("@/lib/prisma", () => {
  const none = async () => [];
  const nothing = async () => null;
  return {
    default: {
      // The page guard looks the signed-in account up.
      user: { findUnique: vi.fn(async () => ({ isActive: true })) },
      itemRequest: { findMany: vi.fn(none) },
      depreciation_settings: { findUnique: vi.fn(nothing) },
      maintenance_schedules: { findMany: vi.fn(none) },
      custom_field_definitions: { findMany: vi.fn(none) },
      custom_field_values: { findMany: vi.fn(none) },
      asset_attachments: { findFirst: vi.fn(nothing) },
    },
  };
});

import AssetsPage from "@/app/assets/page";
import AssetPage from "@/app/assets/[id]/page";
import AssetCreatePage from "@/app/assets/create/page";
import LicenceCreatePage from "@/app/licences/create/page";

function elements(tree: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(tree)) return tree.flatMap(elements);
  if (!tree || typeof tree !== "object" || !("props" in tree)) return [];
  const element = tree as ReactElement<Record<string, unknown>>;
  return [element, ...elements(element.props.children as ReactNode)];
}

function propsOf(tree: ReactNode, name: string) {
  const element = elements(tree).find(
    (e) => typeof e.type === "function" && e.type.name === name,
  );
  if (!element) throw new Error(`${name} is not rendered`);
  return element.props;
}

const ids = (rows: unknown) =>
  (rows as { userid: string }[]).map((row) => row.userid).sort();

function viewer(permissions: string[], isAdmin = false) {
  state.permissions = permissions;
  state.isAdmin = isAdmin;
}

const assetPage = () =>
  AssetPage({ params: Promise.resolve({ id: "theirs" }) });

beforeEach(() => viewer(["asset:view"]));

describe("asset list", () => {
  it("gives a member only the holders and links of the rows shown", async () => {
    const props = propsOf(await AssetsPage(), "AssetsTableClient");

    expect(ids(props.user)).toEqual(["viewer"]);
    expect(ids(props.userAssets)).toEqual(["viewer"]);
  });

  it("gives an administrator every name, to assign assets", async () => {
    viewer(["asset:view"], true);

    const props = propsOf(await AssetsPage(), "AssetsTableClient");

    expect(ids(props.user)).toEqual(["bystander", "holder", "viewer"]);
  });
});

describe("asset page", () => {
  it("gives a member only the holder of this asset", async () => {
    const props = propsOf(await assetPage(), "AssetDetailHeader");

    expect(ids(props.users)).toEqual(["holder"]);
    expect(ids(props.userAssets)).toEqual(["holder"]);
  });

  it("gives an administrator every name, to assign the asset", async () => {
    viewer(["asset:view"], true);

    const props = propsOf(await assetPage(), "AssetDetailHeader");

    expect(ids(props.users)).toEqual(["bystander", "holder", "viewer"]);
  });
});

describe("create forms", () => {
  it("gives no names to someone who cannot assign the new asset", async () => {
    viewer(["asset:create"]);

    const props = propsOf(await AssetCreatePage(), "AssetCreateForm");

    expect(props.users).toEqual([]);
  });

  it("offers names to whoever creates a licence", async () => {
    viewer(["license:create"]);

    const props = propsOf(await LicenceCreatePage(), "LicenceCreateForm");

    expect(ids(props.users)).toEqual(["bystander", "holder", "viewer"]);
  });
});
