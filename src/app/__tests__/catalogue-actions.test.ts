// @vitest-environment happy-dom
import { createElement, type ComponentType, type ReactElement } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * A catalogue list offers create, edit and delete only to people who may use
 * them: administrators, or for component categories the matching permission.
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
  })),
}));
vi.mock("@/lib/auth-guards", () => ({
  requireAuth: vi.fn(async () => ({ user: { id: "viewer-1" } })),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock("@/components/Breadcrumb", () => ({ default: () => null }));
vi.mock("@/components/ConfirmDialog", () => ({
  useConfirm: () => vi.fn(),
}));
vi.mock("@/lib/data", () => {
  const none = async () => [];
  return {
    getLocation: none,
    getManufacturers: none,
    getSuppliers: none,
    getModel: none,
    getStatus: none,
    getCategories: none,
    getAccessoryCategories: none,
    getConsumableCategories: none,
    getLicenceCategories: none,
    getComponentCategories: none,
  };
});

import LocationsPage from "@/app/locations/page";
import ManufacturersPage from "@/app/manufacturers/page";
import SuppliersPage from "@/app/suppliers/page";
import ModelsPage from "@/app/models/page";
import StatusTypesPage from "@/app/statusTypes/page";
import AssetCategoriesPage from "@/app/assetCategories/page";
import AccessoryCategoriesPage from "@/app/accessoryCategories/page";
import ConsumableCategoriesPage from "@/app/consumableCategories/page";
import LicenceCategoriesPage from "@/app/licenceCategories/page";
import ComponentCategoriesPage from "@/app/componentCategories/page";

afterEach(() => {
  cleanup();
  state.isAdmin = false;
  state.permissions = [];
});

const catalogues: Array<
  [string, () => Promise<ReactElement>, Record<string, unknown>]
> = [
  ["locations", LocationsPage, { locationid: "x-1", locationname: "Row one" }],
  [
    "manufacturers",
    ManufacturersPage,
    { manufacturerid: "x-1", manufacturername: "Row one" },
  ],
  ["suppliers", SuppliersPage, { supplierid: "x-1", suppliername: "Row one" }],
  ["models", ModelsPage, { modelid: "x-1", modelname: "Row one" }],
  [
    "statusTypes",
    StatusTypesPage,
    { statustypeid: "x-1", statustypename: "Row one" },
  ],
  [
    "assetCategories",
    AssetCategoriesPage,
    { assetcategorytypeid: "x-1", assetcategorytypename: "Row one" },
  ],
  [
    "accessoryCategories",
    AccessoryCategoriesPage,
    { accessoriecategorytypeid: "x-1", accessoriecategorytypename: "Row one" },
  ],
  [
    "consumableCategories",
    ConsumableCategoriesPage,
    {
      consumablecategorytypeid: "x-1",
      consumablecategorytypename: "Row one",
    },
  ],
  [
    "licenceCategories",
    LicenceCategoriesPage,
    { licencecategorytypeid: "x-1", licencecategorytypename: "Row one" },
  ],
  [
    "componentCategories",
    ComponentCategoriesPage,
    { id: "x-1", name: "Row one" },
  ],
];

/** The table element the page renders next to the breadcrumb. */
async function tableOf(page: () => Promise<ReactElement>) {
  const tree = (await page()) as ReactElement<{ children: ReactElement[] }>;
  const table = tree.props.children[1];
  return {
    type: table.type as ComponentType<Record<string, unknown>>,
    props: table.props as Record<string, unknown>,
  };
}

const actions = () =>
  [
    ...screen.queryAllByRole("link"),
    ...screen.queryAllByRole("button", {
      name: /create|edit|delete|more actions/i,
    }),
  ].map((element) => element.getAttribute("href") ?? element.ariaLabel);

describe.each(catalogues)("%s list", (name, page, row) => {
  it("offers no change to someone who only reads", async () => {
    const { type, props } = await tableOf(page);

    render(createElement(type, { ...props, items: [row] }));

    expect(screen.getAllByText("Row one").length).toBeGreaterThan(0);
    expect(actions()).toEqual([]);
  });

  it("offers an administrator to create", async () => {
    state.isAdmin = true;
    state.permissions = ["component:create"];
    const { type, props } = await tableOf(page);

    render(createElement(type, { ...props, items: [row] }));

    expect(actions()).toContain(`/${name}/create`);
  });
});

describe("component category actions", () => {
  it.each([
    ["component:create", true, false, false],
    ["component:edit", false, true, false],
    ["component:delete", false, false, true],
  ])("follow %s", async (right, canCreate, canEdit, canDelete) => {
    state.permissions = [right];

    const { props } = await tableOf(ComponentCategoriesPage);

    expect(props).toMatchObject({ canCreate, canEdit, canDelete });
  });
});
