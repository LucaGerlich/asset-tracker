// @vitest-environment happy-dom
import { createElement } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import ProcurementDetail from "../[id]/ui/ProcurementDetail";
import PurchaseOrderDetail from "../orders/[id]/ui/PurchaseOrderDetail";
import ProcurementList from "../ui/ProcurementList";

vi.mock("next/navigation", () => {
  const router = { push: vi.fn() };
  return { useParams: () => ({ id: "r-1" }), useRouter: () => router };
});

const person = { userid: "u-1", firstname: "Ada", lastname: "Lovelace" };

const serve = (body: unknown) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify(body))),
  );

const request = (status: string, extra: Record<string, unknown> = {}) => ({
  id: "r-1",
  title: "Laptops",
  status,
  priority: "medium",
  requesterId: "u-1",
  requester: person,
  createdAt: "2026-12-01T00:00:00.000Z",
  items: [],
  purchaseOrders: [],
  approver: null,
  department: null,
  ...extra,
});

const viewer = {
  userId: "u-2",
  isAdmin: false,
  canCreate: false,
  canApprove: false,
  canManageOrders: false,
};

const show = async (
  body: unknown,
  props: Partial<typeof viewer> = {},
): Promise<string[]> => {
  serve(body);
  render(createElement(ProcurementDetail, { ...viewer, ...props }));
  await screen.findByRole("heading", { name: "Laptops" });
  return screen.queryAllByRole("button").map((b) => b.textContent ?? "");
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("purchase request actions", () => {
  it.each(["draft", "pending_approval", "approved"])(
    "offers nothing on a %s request without the permission",
    async (status) => {
      expect(await show(request(status))).toEqual([]);
    },
  );

  it("offers Reject but not Approve on your own request", async () => {
    const own = { userId: "u-1", canApprove: true };
    expect(await show(request("pending_approval"), own)).toEqual(["Reject"]);
  });

  it.each([
    ["another approver", { canApprove: true }],
    ["an administrator", { userId: "u-1", isAdmin: true, canApprove: true }],
  ])("offers Approve to %s", async (_name, props) => {
    expect(await show(request("pending_approval"), props)).toContain("Approve");
  });

  it("offers Submit only to the requester", async () => {
    expect(
      await show(request("draft"), { userId: "u-1", canCreate: true }),
    ).toEqual(["Delete", "Submit for Approval"]);
    cleanup();
    expect(await show(request("draft"), { canCreate: true })).toEqual([]);
  });

  it("offers order generation to who manages orders", async () => {
    expect(await show(request("approved"), { canManageOrders: true })).toEqual([
      "Generate Purchase Order",
    ]);
  });

  it("shows the approver, the department and the orders", async () => {
    await show(
      request("received", {
        approver: { firstname: "Grace", lastname: "Hopper" },
        department: { id: "d-1", name: "Engineering" },
        purchaseOrders: [
          { id: "po-1", poNumber: "PO-1", status: "partially_received" },
        ],
      }),
    );

    expect(screen.getByText("Grace Hopper")).toBeTruthy();
    expect(screen.getByText("Engineering")).toBeTruthy();
    expect(screen.getByText("PO-1")).toBeTruthy();
    expect(screen.getByText("Partially Received")).toBeTruthy();
  });
});

describe("new request link", () => {
  it.each([
    [false, 0],
    [true, 2],
  ])("follows the create permission (%s)", async (canCreate, links) => {
    serve({ data: [] });
    render(createElement(ProcurementList, { canCreate }));
    await screen.findByText("No purchase requests found");

    expect(
      screen.queryAllByRole("link", { name: /(New|Create) Request/ }),
    ).toHaveLength(links);
  });
});

describe("purchase order without linked lines", () => {
  const order = (status: string) => ({
    id: "r-1",
    poNumber: "PO-1",
    supplier: null,
    status,
    totalAmount: "100",
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    purchaseRequestId: "r-1",
    purchaseRequest: { items: [] },
    goodsReceipts: [],
  });

  const open = async (status: string) => {
    serve(order(status));
    render(createElement(PurchaseOrderDetail, { canReceive: true }));
    await screen.findByRole("heading", { name: "PO-1" });
  };

  it("says why an open order cannot receive goods", async () => {
    await open("sent");
    screen.getByText(/no line items are linked to this order/i);
    screen.getByText(/add delivered items to the inventory by hand/i);
    expect(screen.queryByRole("table")).toBeNull();
    expect(
      screen.queryByRole("button", { name: /record receipt/i }),
    ).toBeNull();
  });

  it("asks for nothing once the order is received", async () => {
    await open("received");
    screen.getByText(/no line items are linked to this order/i);
    expect(screen.queryByText(/by hand/i)).toBeNull();
  });
});
