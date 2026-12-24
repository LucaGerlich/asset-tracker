import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  createMockRequest,
  parseResponse,
} from "../../../../tests/setup/test-helpers";

vi.mock("@/lib/prisma");
vi.mock("@/lib/api-auth");
vi.mock("@/lib/logger");
vi.mock("@/lib/cache", () => ({
  invalidateCacheByPrefix: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/audit-log", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/audit-log")>()),
  createAuditLog: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/webhooks", () => ({
  triggerWebhook: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/integrations/slack-teams", () => ({
  notifyIntegrations: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/organization-context", () => ({
  getOrganizationContext: vi
    .fn()
    .mockResolvedValue({ organization: { id: "org-uuid-001" } }),
  scopeToOrganization: (where: object) => where,
}));

import { DELETE as deleteAsset } from "@/app/api/asset/deleteAsset/route";
import { PUT as putById } from "@/app/api/components/[id]/route";
import { PUT as putCollection } from "@/app/api/components/route";
import { PUT as checkIn } from "@/app/api/components/checkout/[id]/route";
import prisma from "@/lib/prisma";
import { invalidateCacheByPrefix } from "@/lib/cache";

const mockPrisma = vi.mocked(prisma, true);
const ID = "11111111-1111-4111-8111-111111111111";

const request = (body: Record<string, unknown>, method = "PUT") =>
  createMockRequest("/api/x", { method, body }) as never;
const params = { params: Promise.resolve({ id: ID }) };

beforeEach(() => {
  vi.clearAllMocks();
  mockPrisma.$queryRaw.mockResolvedValue([{}]);
  mockPrisma.componentCheckout.updateMany.mockResolvedValue({ count: 1 });
});

describe("DELETE /api/asset/deleteAsset", () => {
  it("puts the components checked out to the asset back into stock", async () => {
    mockPrisma.asset.findFirst.mockResolvedValue({ assetid: ID } as never);
    mockPrisma.componentCheckout.findMany.mockResolvedValue([
      { id: "co-1", componentId: "comp-1", quantity: 4 },
    ] as never);

    const res = await deleteAsset(request({ assetId: ID }, "DELETE"));

    expect(res.status).toBe(200);
    expect(mockPrisma.componentCheckout.findMany).toHaveBeenCalledWith({
      where: { assetId: ID, returnedAt: null },
      select: { id: true, componentId: true, quantity: true },
    });
    expect(mockPrisma.component.update).toHaveBeenCalledWith({
      where: { id: "comp-1" },
      data: { remainingQuantity: { increment: 4 } },
    });
    expect(invalidateCacheByPrefix).toHaveBeenCalledWith("components_all");
  });
});

describe.each([
  [
    "PUT /api/components/[id]",
    (body: Record<string, unknown>) => putById(request(body), params),
  ],
  [
    "PUT /api/components",
    (body: Record<string, unknown>) =>
      putCollection(request({ id: ID, ...body })),
  ],
])("%s total quantity", (_, put) => {
  // 5 in total, 3 of them checked out.
  beforeEach(() => {
    mockPrisma.component.findFirst.mockResolvedValue({
      id: ID,
      totalQuantity: 5,
      remainingQuantity: 2,
    } as never);
    mockPrisma.componentCheckout.aggregate.mockResolvedValue({
      _sum: { quantity: 3 },
    } as never);
  });

  it("recalculates the stock from what is checked out", async () => {
    const res = await put({ totalQuantity: 20 });
    expect(res.status).toBe(200);
    expect(mockPrisma.component.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { totalQuantity: 20, remainingQuantity: 17 },
      }),
    );
  });

  it("refuses a total below the number in use", async () => {
    const { status, body } = await parseResponse<{ error: string }>(
      await put({ totalQuantity: 1 }),
    );
    expect(status).toBe(409);
    expect(body.error).toBe(
      "3 are checked out. The total quantity cannot be lower than that.",
    );
    expect(mockPrisma.component.update).not.toHaveBeenCalled();
  });
});

describe("PUT /api/components/checkout/[id]", () => {
  it("returns a component with the body the component page sends", async () => {
    mockPrisma.componentCheckout.findFirst.mockResolvedValue({
      id: ID,
      componentId: "comp-1",
      quantity: 2,
      returnedAt: null,
      component: { id: "comp-1", name: "RAM" },
    } as never);
    mockPrisma.componentCheckout.findUniqueOrThrow.mockResolvedValue({
      id: ID,
    } as never);

    const res = await checkIn(request({ notes: "Returned" }), params);

    expect(res.status).toBe(200);
    expect(mockPrisma.component.update).toHaveBeenCalledWith({
      where: { id: "comp-1" },
      data: { remainingQuantity: { increment: 2 } },
    });
  });
});
