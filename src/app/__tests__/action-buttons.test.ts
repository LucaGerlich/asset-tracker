// @vitest-environment happy-dom
import { createElement, type ReactElement } from "react";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth-client", () => ({
  useSession: () => ({ data: { user: { id: "viewer-1", isadmin: false } } }),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

import ApprovalsPageClient from "@/app/approvals/ui/ApprovalsPageClient";
import AssetReservations from "@/app/assets/[id]/ui/AssetReservations";
import ComponentsTable from "@/app/components/ui/ComponentsTable";
import ComponentDetailClient from "@/app/components/[id]/ui/ComponentDetailClient";
import KitsTable from "@/app/kits/ui/KitsTable";
import AuditCampaignsTable from "@/app/audits/ui/AuditCampaignsTable";
import AuditCampaignActions from "@/app/audits/[id]/ui/AuditCampaignActions";
import { ConfirmProvider } from "@/components/ConfirmDialog";
import DepartmentsTab from "@/app/admin/settings/ui/DepartmentsTab";
import UserResources from "@/app/user/[id]/ui/UserResources";
import MyItemRequestsClient from "@/app/reservations/MyItemRequestsClient";

const person = {
  userid: "other-1",
  firstname: "Ada",
  lastname: "Byron",
  email: "ada@example.com",
};
const stamp = "2027-01-01T00:00:00.000Z";

const reservation = {
  id: "res-1",
  assetId: "asset-1",
  userId: "other-1",
  startDate: stamp,
  endDate: stamp,
  status: "pending",
  notes: null,
  createdAt: stamp,
  asset: { assetid: "asset-1", assetname: "Laptop", assettag: "T-1" },
  user: person,
};

function itemRequest(entityType: string, status = "pending") {
  return {
    id: `req-${entityType}-${status}`,
    entityType,
    entityId: "item-1",
    entityName: entityType,
    userId: "other-1",
    status,
    notes: null,
    quantity: 1,
    createdAt: stamp,
    user: person,
    approver: null,
  };
}

function serve(routes: Record<string, unknown>) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, _init?: RequestInit) => {
      const path = url.split("?")[0];
      return { ok: true, json: async () => routes[path] ?? [] };
    }),
  );
}

/** JSON body of the first write the component sent. */
function savedBody(): unknown {
  const write = vi
    .mocked(fetch)
    .mock.calls.find(([, init]) => init?.method === "PUT");
  return write ? JSON.parse(String(write[1]?.body)) : undefined;
}

const buttons = (name: string) => screen.queryAllByRole("button", { name });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("approvals", () => {
  const show = async (canDecide: boolean, handOutTypes: string[]) => {
    serve({
      "/api/approvals": [],
      "/api/asset/reservations": [reservation],
      "/api/requests": [
        itemRequest("asset"),
        itemRequest("consumable"),
        itemRequest("accessory", "return_pending"),
      ],
    });
    render(createElement(ApprovalsPageClient, { canDecide, handOutTypes }));
    await screen.findByText("Laptop");
    await screen.findAllByText("consumable");
  };

  it("offers Approve only for the item types the viewer may hand out", async () => {
    await show(true, ["asset"]);

    // The reservation and the asset request; the consumable request only Reject
    expect(buttons("Approve")).toHaveLength(2);
    expect(buttons("Reject")).toHaveLength(3);
    expect(buttons("Confirm Collection")).toHaveLength(1);
  });

  it("offers nothing without the approval permission", async () => {
    await show(false, ["asset"]);

    expect(buttons("Approve")).toHaveLength(0);
    expect(buttons("Reject")).toHaveLength(0);
    expect(buttons("Confirm Collection")).toHaveLength(0);
  });
});

describe("asset reservations", () => {
  it.each([
    [true, 1],
    [false, 0],
  ])("decision buttons with canApprove=%s", async (canApprove, count) => {
    serve({ "/api/asset/reservations": [reservation] });
    render(
      createElement(AssetReservations, {
        assetId: "asset-1",
        assetName: "Laptop",
        canApprove,
        canReserve: false,
      }),
    );
    await screen.findByText("Ada Byron");

    expect(screen.queryAllByTitle("Approve")).toHaveLength(count);
    expect(screen.queryAllByTitle("Reject")).toHaveLength(count);
    expect(screen.queryAllByTitle("Cancel")).toHaveLength(count);
  });
});

describe("my item requests", () => {
  const booking = { ...reservation, status: "approved", endDate: stamp };

  it("cancels a booking through its own route and offers no Return", async () => {
    serve({ "/api/asset/reservations": [booking] });
    render(createElement(MyItemRequestsClient));
    await screen.findByText("Laptop (T-1)");

    expect(buttons("Return Asset")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    await waitFor(() =>
      expect(savedBody()).toEqual({ id: "res-1", status: "cancelled" }),
    );
    const write = vi
      .mocked(fetch)
      .mock.calls.find(([, init]) => init?.method === "PUT");
    expect(write?.[0]).toBe("/api/asset/reservations");
  });

  it("labels overdue loans and waiting returns", async () => {
    serve({
      "/api/requests": [
        { ...itemRequest("asset", "approved"), endDate: "2020-01-01" },
        itemRequest("accessory", "return_pending"),
      ],
    });
    render(createElement(MyItemRequestsClient));

    expect(await screen.findByText("Overdue")).toBeTruthy();
    expect(screen.getByText("Return Pending")).toBeTruthy();
    // An overdue loan can still be returned
    expect(buttons("Return Asset")).toHaveLength(1);
  });
});

describe("user resources", () => {
  const show = (canAssignAccessories: boolean, canAssignLicences: boolean) =>
    render(
      createElement(UserResources, {
        user: { userid: "user-2" },
        accessories: [{ accessorieid: "acc-1", accessoriename: "Mouse" }],
        licences: [{ licenceid: "lic-1", licencekey: "KEY" }],
        allAccessories: [],
        allLicences: [],
        canAssignAccessories,
        canAssignLicences,
      }),
    );

  it.each([
    [false, false, 0],
    [true, false, 1],
    [false, true, 1],
    [true, true, 2],
  ])("accessories=%s licences=%s", (accessories, licences, count) => {
    show(accessories, licences);

    expect(buttons("Assign")).toHaveLength(count);
    expect(buttons("Unassign")).toHaveLength(count);
  });
});

const withConfirm = (element: ReactElement) =>
  render(createElement(ConfirmProvider, null, element));
const links = (name: string | RegExp) =>
  screen.queryAllByRole("link", { name });

describe.each([false, true])("inventory actions allowed=%s", (allowed) => {
  const count = allowed ? 1 : 0;

  it("component list", () => {
    withConfirm(
      createElement(ComponentsTable, {
        items: [
          {
            id: "c-1",
            name: "RAM",
            serialNumber: null,
            totalQuantity: 1,
            remainingQuantity: 1,
            minQuantity: 0,
            purchasePrice: null,
            category: null,
            manufacturer: null,
            supplier: null,
            location: null,
          },
        ],
        categories: [],
        manufacturers: [],
        suppliers: [],
        canCreate: allowed,
        canEdit: allowed,
        canDelete: allowed,
      }),
    );

    expect(links("Create Component")).toHaveLength(count);
    expect(links("Edit")).toHaveLength(count);
    expect(buttons("Delete")).toHaveLength(count);
  });

  it("component checkout and return", () => {
    withConfirm(
      createElement(ComponentDetailClient, {
        componentId: "c-1",
        remainingQuantity: 1,
        assets: [],
        checkouts: [
          {
            id: "co-1",
            quantity: 1,
            notes: null,
            checkedOutAt: stamp,
            asset: reservation.asset,
            checkedOutByUser: person,
          },
        ],
        canEdit: allowed,
      }),
    );

    expect(buttons("Checkout to Asset")).toHaveLength(count);
    expect(buttons("Return")).toHaveLength(count);
  });

  it("kit list", () => {
    render(
      createElement(KitsTable, {
        kits: [
          {
            id: "k-1",
            name: "Starter",
            isActive: true,
            items: [],
            createdAt: stamp,
          },
        ],
        canCreate: allowed,
        canDelete: allowed,
      }),
    );

    expect(buttons("Delete")).toHaveLength(count);
  });

  it("audit list", () => {
    withConfirm(
      createElement(AuditCampaignsTable, {
        campaigns: [
          {
            id: "a-1",
            name: "Yearly",
            status: "draft",
            scopeType: "all",
            createdAt: stamp,
            creator: person,
            _count: { entries: 0, auditors: 0 },
          },
        ],
        canCreate: allowed,
        canDelete: allowed,
      }),
    );

    expect(buttons("Delete")).toHaveLength(count);
  });

  it("audit campaign actions", () => {
    for (const status of ["draft", "active"]) {
      withConfirm(
        createElement(AuditCampaignActions, {
          campaignId: "a-1",
          status,
          canEdit: allowed,
          canScan: allowed,
        }),
      );
    }

    expect(buttons("Activate")).toHaveLength(count);
    expect(buttons("Complete")).toHaveLength(count);
    expect(links(/Start Scan/)).toHaveLength(count);
  });
});

describe("department form", () => {
  it("saves 'no parent' as null", async () => {
    serve({
      "/api/departments": [
        {
          id: "d-1",
          name: "Support",
          description: null,
          organizationId: "org-1",
          parentId: null,
          _count: { users: 0 },
        },
      ],
      "/api/organizations": [{ id: "org-1", name: "Org" }],
    });
    withConfirm(createElement(DepartmentsTab));
    await screen.findByText("Support");

    fireEvent.click(screen.getByRole("button", { name: "Edit department" }));
    fireEvent.click(screen.getByRole("button", { name: "Update" }));

    await waitFor(() => expect(savedBody()).toMatchObject({ parentId: null }));
  });
});
