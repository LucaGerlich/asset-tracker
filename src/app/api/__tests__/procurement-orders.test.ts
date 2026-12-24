import { Prisma } from "@prisma/client";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { stubCloudMode } from "../../../../tests/setup/cloud-mode";
import { NextRequest } from "next/server";
import {
  createMockRequest,
  parseResponse,
} from "../../../../tests/setup/test-helpers";

vi.mock("@/lib/prisma");
vi.mock("@/lib/api-auth");
vi.mock("@/lib/logger");
vi.mock("@/lib/audit-log", () => ({
  createAuditLog: vi.fn().mockResolvedValue(undefined),
  AUDIT_ACTIONS: { CREATE: "CREATE" },
}));
vi.mock("@/lib/organization-context", () => ({
  getOrganizationContext: vi
    .fn()
    .mockResolvedValue({ organization: { id: "org-uuid-001" } }),
  scopeToOrganization: <T extends Record<string, unknown>>(
    where: T,
    orgId?: string | null,
  ) => ({ ...where, organizationId: orgId ?? null }),
}));
vi.mock("@/lib/entitlements", () => ({
  getEffectiveEntitlements: vi.fn().mockResolvedValue({
    features: [],
    maxAssets: null,
    maxUsers: null,
  }),
}));
vi.mock("@/lib/po-number", () => ({
  generatePONumber: vi.fn().mockResolvedValue("PO-202612-0001"),
}));

import { POST as generatePo } from "@/app/api/procurement/requests/[id]/generate-po/route";
import { POST as receive } from "@/app/api/procurement/orders/[id]/receive/route";
import { GET as getOrder } from "@/app/api/procurement/orders/[id]/route";
import { GET as getPdf } from "@/app/api/procurement/orders/[id]/pdf/route";
import prisma from "@/lib/prisma";
import { getEffectiveEntitlements } from "@/lib/entitlements";
import {
  buildReceivePayload,
  toOrderDetailView,
  toOrderListRow,
} from "@/app/procurement/orders/orderViews";
import { receiveGoodsSchema } from "@/lib/procurement-receipt";

const mockPrisma = vi.mocked(prisma, true);

const ORG = "org-uuid-001";
const REQUEST_ID = "11111111-1111-4111-8111-111111111111";
const PO_ID = "22222222-2222-4222-8222-222222222222";
const ITEM_A = "33333333-3333-4333-8333-333333333333";
const ITEM_B = "44444444-4444-4444-8444-444444444444";

const generate = () =>
  generatePo(
    createMockRequest(`/api/procurement/requests/${REQUEST_ID}/generate-po`, {
      method: "POST",
    }) as NextRequest,
    { params: Promise.resolve({ id: REQUEST_ID }) },
  );

const receiveBody = (
  items: { itemId: string; receivedQty: number; condition?: string }[],
) =>
  receive(
    createMockRequest(`/api/procurement/orders/${PO_ID}/receive`, {
      method: "POST",
      body: {
        items: items.map((item) => ({ condition: "good", ...item })),
      },
    }) as NextRequest,
    { params: Promise.resolve({ id: PO_ID }) },
  );

describe("POST /api/procurement/requests/[id]/generate-po", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPrisma.purchaseRequest.findFirst.mockResolvedValue({
      id: REQUEST_ID,
      title: "Laptops",
      status: "approved",
      items: [
        {
          id: ITEM_A,
          supplierId: null,
          quantity: 2,
          estimatedUnitCost: 100,
        },
      ],
    } as never);
    mockPrisma.purchaseRequest.updateMany.mockResolvedValue({
      count: 1,
    } as never);
    mockPrisma.purchaseOrder.create.mockResolvedValue({
      id: PO_ID,
      poNumber: "PO-202612-0001",
      supplierId: null,
    } as never);
  });

  it("moves the request to ordered before creating any order", async () => {
    const res = await generate();

    expect(res.status).toBe(201);
    expect(mockPrisma.purchaseRequest.updateMany).toHaveBeenCalledWith({
      where: { id: REQUEST_ID, organizationId: ORG, status: "approved" },
      data: { status: "ordered" },
    });
    expect(
      mockPrisma.purchaseRequest.updateMany.mock.invocationCallOrder[0],
    ).toBeLessThan(mockPrisma.purchaseOrder.create.mock.invocationCallOrder[0]);
  });

  it("answers 409 for the second generation and creates nothing", async () => {
    mockPrisma.purchaseRequest.updateMany.mockResolvedValue({
      count: 0,
    } as never);

    const res = await generate();
    const { status, body } = await parseResponse<{ error: string }>(res);

    expect(status).toBe(409);
    expect(body.error).toBe(
      "This request has already been ordered or is no longer approved",
    );
    expect(mockPrisma.purchaseOrder.create).not.toHaveBeenCalled();
  });

  it("answers 409 instead of 500 when the serialization failure outlasts the retries", async () => {
    mockPrisma.purchaseRequest.updateMany.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError("conflict", {
        code: "P2034",
        clientVersion: "test",
      }),
    );
    const res = await generate();
    expect(res.status).toBe(409);
    // first run plus three retries
    expect(mockPrisma.purchaseRequest.updateMany).toHaveBeenCalledTimes(4);
  });

  it("assigns every line to the order of its supplier", async () => {
    mockPrisma.purchaseRequest.findFirst.mockResolvedValue({
      id: REQUEST_ID,
      title: "Laptops",
      status: "approved",
      items: [
        { id: ITEM_A, supplierId: "s-1", quantity: 1 },
        { id: ITEM_B, supplierId: null, quantity: 1 },
      ],
    } as never);
    mockPrisma.purchaseOrder.create
      .mockResolvedValueOnce({ id: "po-1", supplierId: "s-1" } as never)
      .mockResolvedValueOnce({ id: "po-2", supplierId: null } as never);

    await generate();

    expect(mockPrisma.purchaseRequestItem.updateMany.mock.calls).toEqual([
      [{ where: { id: { in: [ITEM_A] } }, data: { purchaseOrderId: "po-1" } }],
      [{ where: { id: { in: [ITEM_B] } }, data: { purchaseOrderId: "po-2" } }],
    ]);
  });

  it("keeps the 404 for a missing request", async () => {
    mockPrisma.purchaseRequest.findFirst.mockResolvedValue(null);
    const res = await generate();
    expect(res.status).toBe(404);
    expect(mockPrisma.purchaseRequest.updateMany).not.toHaveBeenCalled();
  });
});

describe("POST /api/procurement/orders/[id]/receive", () => {
  const line = (id: string, quantity: number, entityType = "other") => ({
    id,
    purchaseRequestId: REQUEST_ID,
    entityType,
    description: "Laptop",
    quantity,
    receivedQuantity: 0,
    estimatedUnitCost: 100,
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mockPrisma.purchaseOrder.findFirst.mockResolvedValue({
      id: PO_ID,
      poNumber: "PO-202612-0001",
      status: "sent",
      purchaseRequestId: REQUEST_ID,
    } as never);
    mockPrisma.purchaseRequestItem.findMany.mockResolvedValue([
      line(ITEM_A, 5, "asset"),
      line(ITEM_B, 3),
    ] as never);
    mockPrisma.purchaseRequestItem.updateMany.mockResolvedValue({
      count: 1,
    } as never);
    mockPrisma.purchaseOrder.updateMany.mockResolvedValue({
      count: 1,
    } as never);
    mockPrisma.goodsReceipt.create.mockResolvedValue({ id: "gr-1" } as never);
    mockPrisma.asset.create.mockImplementation((async (args: {
      data: { assettag: string };
    }) => ({
      assetid: `asset-${args.data.assettag}`,
      assetname: "Laptop",
      assettag: args.data.assettag,
    })) as never);
  });

  describe("asset limit", () => {
    beforeEach(() => {
      vi.mocked(getEffectiveEntitlements).mockResolvedValue({
        features: [],
        maxAssets: 10,
        maxUsers: null,
      });
    });

    afterEach(() => {
      vi.mocked(getEffectiveEntitlements).mockResolvedValue({
        features: [],
        maxAssets: null,
        maxUsers: null,
      });
      vi.unstubAllEnvs();
    });

    it("answers 403 limit_reached and creates no asset when the receipt does not fit", async () => {
      stubCloudMode();
      mockPrisma.asset.count.mockResolvedValue(9);

      const res = await receiveBody([{ itemId: ITEM_A, receivedQty: 2 }]);
      const { status, body } =
        await parseResponse<Record<string, unknown>>(res);

      expect(status).toBe(403);
      expect(body).toMatchObject({ code: "limit_reached", resource: "assets" });
      expect(mockPrisma.asset.create).not.toHaveBeenCalled();
    });

    it("creates the assets when the receipt fits", async () => {
      stubCloudMode();
      mockPrisma.asset.count.mockResolvedValue(8);

      const res = await receiveBody([{ itemId: ITEM_A, receivedQty: 2 }]);

      expect(res.status).toBe(201);
      expect(mockPrisma.asset.create).toHaveBeenCalledTimes(2);
    });

    it("needs no room for a receipt without asset lines", async () => {
      stubCloudMode();
      mockPrisma.asset.count.mockResolvedValue(10);

      const res = await receiveBody([{ itemId: ITEM_B, receivedQty: 1 }]);

      expect(res.status).toBe(201);
    });
  });

  it("raises each line only while the ordered quantity is not exceeded", async () => {
    const res = await receiveBody([{ itemId: ITEM_A, receivedQty: 2 }]);

    expect(res.status).toBe(201);
    expect(mockPrisma.purchaseRequestItem.updateMany).toHaveBeenCalledWith({
      where: {
        id: ITEM_A,
        purchaseRequestId: REQUEST_ID,
        receivedQuantity: { lte: 3 },
      },
      data: { receivedQuantity: { increment: 2 } },
    });
    expect(mockPrisma.asset.create).toHaveBeenCalledTimes(2);
  });

  it("answers 409 when a line would exceed the ordered quantity", async () => {
    // Behave like the database: the stored quantity is 0, so the condition
    // only matches when the upper bound is not negative.
    mockPrisma.purchaseRequestItem.updateMany.mockImplementation((async (args: {
      where: { receivedQuantity: { lte: number } };
    }) => ({ count: 0 <= args.where.receivedQuantity.lte ? 1 : 0 })) as never);

    const res = await receiveBody([{ itemId: ITEM_B, receivedQty: 4 }]);
    const { status, body } = await parseResponse<{ error: string }>(res);

    expect(status).toBe(409);
    expect(body.error).toBe(
      "Received quantity would exceed the ordered quantity",
    );
    expect(mockPrisma.purchaseRequestItem.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          receivedQuantity: { lte: -1 },
        }),
      }),
    );
    expect(mockPrisma.goodsReceipt.create).not.toHaveBeenCalled();
  });

  it("answers 409 when a concurrent receipt already raised the line", async () => {
    mockPrisma.purchaseRequestItem.updateMany.mockResolvedValue({
      count: 0,
    } as never);

    const res = await receiveBody([{ itemId: ITEM_A, receivedQty: 1 }]);

    expect(res.status).toBe(409);
    expect(mockPrisma.asset.create).not.toHaveBeenCalled();
    expect(mockPrisma.goodsReceipt.create).not.toHaveBeenCalled();
  });

  it.each(["received", "cancelled"])(
    "answers 409 for an order in status %s",
    async (orderStatus) => {
      mockPrisma.purchaseOrder.findFirst.mockResolvedValue({
        id: PO_ID,
        poNumber: "PO-202612-0001",
        status: orderStatus,
        purchaseRequestId: REQUEST_ID,
      } as never);

      const res = await receiveBody([{ itemId: ITEM_A, receivedQty: 1 }]);

      expect(res.status).toBe(409);
      expect(mockPrisma.purchaseRequestItem.updateMany).not.toHaveBeenCalled();
    },
  );

  it("answers 409 when the order status changed before the final update", async () => {
    mockPrisma.purchaseOrder.updateMany.mockResolvedValue({
      count: 0,
    } as never);
    const res = await receiveBody([{ itemId: ITEM_B, receivedQty: 1 }]);
    expect(res.status).toBe(409);
  });

  it("reads only the lines of this order, before and after the receipt", async () => {
    await receiveBody([{ itemId: ITEM_B, receivedQty: 1 }]);

    expect(mockPrisma.purchaseRequestItem.findMany.mock.calls).toEqual([
      [{ where: { purchaseOrderId: PO_ID } }],
      [{ where: { purchaseOrderId: PO_ID } }],
    ]);
  });

  describe("request completion", () => {
    const delivered = () =>
      mockPrisma.purchaseRequestItem.findMany
        .mockResolvedValueOnce([line(ITEM_B, 3)] as never)
        .mockResolvedValueOnce([
          { ...line(ITEM_B, 3), receivedQuantity: 3 },
        ] as never);

    it("marks the request received once every order is complete", async () => {
      delivered();
      mockPrisma.purchaseOrder.count.mockResolvedValue(0);

      const res = await receiveBody([{ itemId: ITEM_B, receivedQty: 3 }]);

      expect(res.status).toBe(201);
      expect(mockPrisma.purchaseOrder.count).toHaveBeenCalledWith({
        where: {
          purchaseRequestId: REQUEST_ID,
          status: { notIn: ["received", "cancelled"] },
        },
      });
      expect(mockPrisma.purchaseRequest.updateMany).toHaveBeenLastCalledWith({
        where: { id: REQUEST_ID, organizationId: ORG, status: "ordered" },
        data: { status: "received" },
      });
    });

    it("keeps the request ordered while another order is open", async () => {
      delivered();
      mockPrisma.purchaseOrder.count.mockResolvedValue(1);

      await receiveBody([{ itemId: ITEM_B, receivedQty: 3 }]);

      expect(mockPrisma.purchaseRequest.updateMany).not.toHaveBeenCalledWith(
        expect.objectContaining({ data: { status: "received" } }),
      );
    });

    it("locks the request first, so two receipts cannot miss each other", async () => {
      await receiveBody([{ itemId: ITEM_B, receivedQty: 1 }]);

      expect(
        mockPrisma.purchaseRequest.updateMany.mock.invocationCallOrder[0],
      ).toBeLessThan(
        mockPrisma.purchaseRequestItem.updateMany.mock.invocationCallOrder[0],
      );
    });
  });

  it("gives received assets the organization's Available status", async () => {
    mockPrisma.statusType.findFirst.mockResolvedValue({
      statustypeid: "status-available",
    } as never);

    await receiveBody([{ itemId: ITEM_A, receivedQty: 1 }]);

    expect(mockPrisma.statusType.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          statustypename: { equals: "Available", mode: "insensitive" },
          organizationId: ORG,
        },
      }),
    );
    expect(mockPrisma.asset.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ statustypeid: "status-available" }),
    });
  });

  it("keeps the 404 for a missing order and 400 for a foreign item", async () => {
    mockPrisma.purchaseOrder.findFirst.mockResolvedValueOnce(null);
    expect(
      (await receiveBody([{ itemId: ITEM_A, receivedQty: 1 }])).status,
    ).toBe(404);

    const foreign = "55555555-5555-4555-8555-555555555555";
    expect(
      (await receiveBody([{ itemId: foreign, receivedQty: 1 }])).status,
    ).toBe(400);
  });

  it("updates the lines in id order and merges a line that appears twice", async () => {
    await receiveBody([
      { itemId: ITEM_B, receivedQty: 1 },
      { itemId: ITEM_A, receivedQty: 1 },
      { itemId: ITEM_B, receivedQty: 1 },
    ]);

    const calls = mockPrisma.purchaseRequestItem.updateMany.mock.calls.map(
      (call) => call[0] as { where: { id: string }; data: unknown },
    );
    expect(calls.map((c) => c.where.id)).toEqual(
      [ITEM_A, ITEM_B].sort((a, b) => a.localeCompare(b)),
    );
    const forB = calls.find((c) => c.where.id === ITEM_B);
    expect(forB?.data).toEqual({ receivedQuantity: { increment: 2 } });
  });

  it.each([
    [
      "a serialization failure",
      new Prisma.PrismaClientKnownRequestError("conflict", {
        code: "P2034",
        clientVersion: "test",
      }),
    ],
    [
      "a deadlock",
      new Prisma.PrismaClientKnownRequestError("deadlock", {
        code: "P2010",
        clientVersion: "test",
        meta: { code: "40P01" },
      }),
    ],
  ])("answers 409 on %s", async (_name, error) => {
    mockPrisma.purchaseRequestItem.updateMany.mockRejectedValue(error);
    const res = await receiveBody([{ itemId: ITEM_A, receivedQty: 1 }]);
    expect(res.status).toBe(409);
  });

  it("gives auto-created assets distinct tags even within the same millisecond", async () => {
    vi.spyOn(Date, "now").mockReturnValue(1_700_000_000_000);
    try {
      await receiveBody([{ itemId: ITEM_A, receivedQty: 2 }]);
      await receiveBody([{ itemId: ITEM_A, receivedQty: 2 }]);
    } finally {
      vi.mocked(Date.now).mockRestore();
    }

    const tags = mockPrisma.asset.create.mock.calls.map(
      (call) => (call[0] as { data: { assettag: string } }).data.assettag,
    );
    expect(tags).toHaveLength(4);
    expect(new Set(tags).size).toBe(4);
    for (const tag of tags) expect(tag).toMatch(/^AUTO-/);
  });
});

describe("lines of a purchase order", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPrisma.purchaseOrder.findFirst.mockResolvedValue(null);
  });

  it.each([
    ["GET", getOrder],
    ["PDF", getPdf],
  ])("%s loads only the lines of that order", async (_name, handler) => {
    await handler(
      createMockRequest(`/api/procurement/orders/${PO_ID}`) as NextRequest,
      { params: Promise.resolve({ id: PO_ID }) },
    );

    expect(mockPrisma.purchaseOrder.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        include: expect.objectContaining({
          purchaseRequest: {
            include: expect.objectContaining({
              items: expect.objectContaining({
                where: { purchaseOrderId: PO_ID },
              }),
            }),
          },
        }),
      }),
    );
  });
});

describe("order page mapping", () => {
  const listItem = {
    id: PO_ID,
    poNumber: "PO-202612-0001",
    supplier: { supplierid: "s-1", suppliername: "Acme" },
    status: "sent",
    totalAmount: "1234.50",
    createdAt: "2026-12-01T10:00:00.000Z",
    updatedAt: "2026-12-01T10:00:00.000Z",
    purchaseRequest: { id: REQUEST_ID, title: "Laptops" },
  };

  it("maps a list row with supplier object and Decimal string total", () => {
    expect(toOrderListRow(listItem)).toEqual({
      id: PO_ID,
      poNumber: "PO-202612-0001",
      supplierName: "Acme",
      status: "sent",
      total: 1234.5,
      createdAt: "2026-12-01T10:00:00.000Z",
    });
  });

  it("maps a list row without supplier and total", () => {
    const row = toOrderListRow({
      ...listItem,
      supplier: null,
      totalAmount: null,
    });
    expect(row.supplierName).toBeNull();
    expect(row.total).toBe(0);
  });

  const detail = {
    ...listItem,
    supplier: {
      supplierid: "s-1",
      suppliername: "Acme",
      email: null,
      phonenumber: null,
      website: null,
    },
    purchaseRequestId: REQUEST_ID,
    purchaseRequest: {
      id: REQUEST_ID,
      title: "Laptops",
      items: [
        {
          id: ITEM_A,
          entityType: "asset",
          description: "Laptop",
          quantity: 5,
          estimatedUnitCost: "100.00",
          receivedQuantity: 2,
        },
        {
          id: ITEM_B,
          entityType: "other",
          description: "Dock",
          quantity: 1,
          estimatedUnitCost: null,
          receivedQuantity: 0,
        },
      ],
    },
    goodsReceipts: [
      {
        id: "gr-1",
        receivedAt: "2026-12-02T10:00:00.000Z",
        receivedBy: "u-1",
        notes: null,
        items: [{ itemId: ITEM_A, receivedQty: 2, condition: "good" }],
        receiver: {
          userid: "u-1",
          firstname: "Ada",
          lastname: "Lovelace",
          email: "ada@x.test",
        },
      },
    ],
  };

  it("maps the detail from purchaseRequest.items, receiver and receivedQty", () => {
    const view = toOrderDetailView(detail);

    expect(view.supplierName).toBe("Acme");
    expect(view.total).toBe(1234.5);
    expect(view.items).toEqual([
      {
        id: ITEM_A,
        entityType: "asset",
        description: "Laptop",
        quantity: 5,
        estimatedUnitCost: 100,
        receivedQuantity: 2,
      },
      {
        id: ITEM_B,
        entityType: "other",
        description: "Dock",
        quantity: 1,
        estimatedUnitCost: 0,
        receivedQuantity: 0,
      },
    ]);
    expect(view.goodsReceipts[0]).toMatchObject({
      receivedByName: "Ada Lovelace",
      items: [{ itemId: ITEM_A, receivedQty: 2, condition: "good" }],
    });
  });

  it("survives an order without request, receiver or valid receipt items", () => {
    const view = toOrderDetailView({
      ...detail,
      supplier: null,
      purchaseRequest: null,
      goodsReceipts: [
        { ...detail.goodsReceipts[0], receiver: null, items: "broken" },
      ],
    });

    expect(view.items).toEqual([]);
    expect(view.supplierName).toBeNull();
    expect(view.goodsReceipts[0].receivedByName).toBeNull();
    expect(view.goodsReceipts[0].items).toEqual([]);
  });

  it("builds a receive payload the API schema accepts", () => {
    const payload = buildReceivePayload(
      [
        { itemId: ITEM_A, quantityReceived: 2, condition: "good" },
        { itemId: ITEM_B, quantityReceived: 0, condition: "damaged" },
      ],
      "   ",
    );

    expect(payload).toEqual({
      items: [{ itemId: ITEM_A, receivedQty: 2, condition: "good" }],
    });
    expect(receiveGoodsSchema.safeParse(payload).success).toBe(true);

    const withNotes = buildReceivePayload(
      [{ itemId: ITEM_A, quantityReceived: 1, condition: "good" }],
      " box damaged ",
    );
    expect(withNotes.notes).toBe("box damaged");
    expect(receiveGoodsSchema.safeParse(withNotes).success).toBe(true);
  });
});
