// @vitest-environment happy-dom
import { createElement } from "react";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { toast } from "sonner";

import ProcurementList from "@/app/procurement/ui/ProcurementList";
import PurchaseOrderDetail from "@/app/procurement/orders/[id]/ui/PurchaseOrderDetail";
import MaintenancePageClient from "@/app/maintenance/ui/MaintenancePageClient";
import UserResources from "@/app/user/[id]/ui/UserResources";
import ReturnItemButton from "@/components/ReturnItemButton";
import CustomFieldsAdminTab from "@/app/admin/settings/ui/CustomFieldsAdminTab";

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "r-1" }),
  useRouter: () => router,
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));

const serve = (body: unknown, status = 200) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify(body), { status })),
  );

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("purchase request list", () => {
  it("shows the stored estimated total", async () => {
    serve([
      {
        id: "r-1",
        title: "Laptops",
        status: "draft",
        priority: "medium",
        estimatedTotal: "2400.00",
        createdAt: "2026-12-01T00:00:00.000Z",
        _count: { items: 1 },
      },
    ]);
    render(createElement(ProcurementList, { canCreate: false }));

    expect(await screen.findByText("$2,400.00")).toBeTruthy();
  });
});

describe("goods receipt history", () => {
  it("numbers the receipts in the order the goods arrived", async () => {
    const receipt = (id: string, notes: string, receivedAt: string) => ({
      id,
      notes,
      receivedAt,
      receivedBy: null,
      lines: [],
    });
    serve({
      id: "r-1",
      poNumber: "PO-1",
      supplier: null,
      status: "received",
      totalAmount: "100",
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
      purchaseRequestId: "r-1",
      purchaseRequest: { items: [] },
      // Newest first, as the API sends them.
      goodsReceipts: [
        receipt("b", "second", "2026-12-03T00:00:00.000Z"),
        receipt("a", "first", "2026-12-02T00:00:00.000Z"),
      ],
    });
    render(createElement(PurchaseOrderDetail, { canReceive: false }));
    await screen.findByRole("heading", { name: "PO-1" });

    const text = document.body.textContent ?? "";
    expect(text.indexOf("Receipt #2")).toBeGreaterThan(-1);
    expect(text.indexOf("Receipt #2")).toBeLessThan(text.indexOf("Receipt #1"));
  });
});

describe("maintenance list west of UTC", () => {
  const zone = process.env.TZ;
  beforeAll(() => {
    process.env.TZ = "America/New_York";
  });
  afterAll(() => {
    process.env.TZ = zone;
  });

  it("shows the stored calendar day as the due date", async () => {
    serve([
      {
        id: "m-1",
        title: "Service",
        frequency: "monthly",
        nextDueDate: "2026-12-24T00:00:00.000Z",
        asset: { assetname: "Laptop" },
        user: null,
      },
    ]);
    render(createElement(MaintenancePageClient, { users: [] }));

    const day = new Date("2026-12-24").toLocaleDateString(undefined, {
      timeZone: "UTC",
    });
    expect((await screen.findAllByText(day)).length).toBeGreaterThan(0);
  });
});

describe("assigning from the user page", () => {
  const show = () =>
    render(
      createElement(UserResources, {
        user: { userid: "u-1" },
        accessories: [],
        licences: [{ licenceid: "1394475a-5b8e-43a3-9ad9-14cb13d3a3bf" }],
        allAccessories: [],
        allLicences: [],
        canAssignAccessories: true,
        canAssignLicences: true,
      } as never),
    );

  it("names a licence without a key readably", () => {
    show();

    expect(screen.getByText("Licence (1394475a)")).toBeTruthy();
  });

  it("shows the reason the server gives", async () => {
    serve({ error: "Licence not held by this person" }, 409);
    show();

    fireEvent.click(screen.getByRole("button", { name: "Unassign" }));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("Unassign failed", {
        description: "Licence not held by this person",
      }),
    );
  });
});

describe("returning an item", () => {
  it("keeps the message and refreshes what is on screen", async () => {
    serve({});
    const onReturned = vi.fn();
    render(
      createElement(ReturnItemButton, {
        entityId: "a-1",
        entityName: "Mouse",
        entityType: "accessory",
        onReturned,
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: "Return Accessory" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm Return" }));

    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
    expect(onReturned).toHaveBeenCalled();
    expect(toast.success).toHaveBeenCalled();
  });
});

describe("custom field settings", () => {
  it("offers only delete for a field of a type that no longer takes them", async () => {
    const field = { fieldType: "text", isRequired: false, options: null };
    serve([
      { ...field, id: "f-1", name: "Rack", entityType: "asset" },
      { ...field, id: "f-2", name: "Case", entityType: "kit" },
    ]);
    render(createElement(CustomFieldsAdminTab, { canEdit: true }));

    await screen.findByText("Case");
    expect(screen.getByText("Kit")).toBeTruthy();
    expect(screen.getAllByLabelText("Edit")).toHaveLength(1);
    expect(screen.getAllByLabelText("Delete")).toHaveLength(2);
  });
});
