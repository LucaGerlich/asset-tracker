// @vitest-environment happy-dom
import { createElement } from "react";
import { cleanup, render, screen } from "@testing-library/react";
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
import UserResources from "@/app/user/[id]/ui/UserResources";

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
    vi.fn(async (url: string) => {
      const path = url.split("?")[0];
      return { ok: true, json: async () => routes[path] ?? [] };
    }),
  );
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
      }),
    );
    await screen.findByText("Ada Byron");

    expect(screen.queryAllByTitle("Approve")).toHaveLength(count);
    expect(screen.queryAllByTitle("Reject")).toHaveLength(count);
    expect(screen.queryAllByTitle("Cancel")).toHaveLength(count);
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
