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
  createAuditLogWithDiff: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/webhooks", () => ({
  triggerWebhook: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/integrations/slack-teams", () => ({
  notifyIntegrations: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/tenant-limits", () => ({
  withCapacity: vi.fn(
    async (_org: string, _kind: string, work: (tx: unknown) => unknown) =>
      work((await import("@/lib/prisma")).default),
  ),
}));
vi.mock("@/lib/organization-context", () => ({
  getOrganizationContext: vi
    .fn()
    .mockResolvedValue({ organization: { id: "org-uuid-001" } }),
  scopeToOrganization: (where: object) => where,
}));

import { PUT as putAccessory } from "@/app/api/accessories/route";
import { PUT as putConsumable } from "@/app/api/consumable/route";
import { POST as addAsset } from "@/app/api/asset/addAsset/route";
import { POST as postAsset, PUT as putAsset } from "@/app/api/asset/route";
import { POST as checkOut } from "@/app/api/asset/checkout/route";
import { POST as bulkCheckOut } from "@/app/api/asset/checkout/bulk/route";
import prisma from "@/lib/prisma";

const mockPrisma = vi.mocked(prisma, true);
const ID = "11111111-1111-4111-8111-111111111111";

const request = (body: Record<string, unknown>, method = "PUT") =>
  createMockRequest("/api/x", { method, body }) as never;

const assetBody = {
  assetname: "Laptop",
  assettag: "T-1",
  serialnumber: "S-1",
};

beforeEach(() => {
  vi.clearAllMocks();
  mockPrisma.accessories.findFirst.mockResolvedValue({
    accessorieid: ID,
  } as never);
  mockPrisma.consumable.findFirst.mockResolvedValue({
    consumableid: ID,
  } as never);
  mockPrisma.asset.findFirst.mockResolvedValue({ assetid: ID } as never);
  mockPrisma.asset.create.mockResolvedValue({ assetid: ID } as never);
});

describe("clearing values", () => {
  it("clears an accessory price with null", async () => {
    const res = await putAccessory(
      request({ accessorieid: ID, purchaseprice: null }),
    );
    expect(res.status).toBe(200);
    expect(mockPrisma.accessories.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ purchaseprice: null }),
      }),
    );
  });

  it.each(["quantity", "minQuantity"])(
    "refuses an empty consumable %s",
    async (field) => {
      const { status, body } = await parseResponse<{ error: string }>(
        await putConsumable(request({ consumableid: ID, [field]: null })),
      );
      expect(status).toBe(400);
      expect(body.error).toBe("Quantity and minimum quantity cannot be empty");
      expect(mockPrisma.consumable.update).not.toHaveBeenCalled();
    },
  );
});

describe("POST /api/asset/addAsset", () => {
  it("stores both warranty fields", async () => {
    const res = await addAsset(
      request(
        { ...assetBody, warrantyMonths: 24, warrantyExpires: "2028-01-01" },
        "POST",
      ),
    );
    expect(res.status).toBe(201);
    expect(mockPrisma.asset.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        warrantyMonths: 24,
        warrantyExpires: new Date("2028-01-01"),
      }),
    });
  });
});

describe("dates on the asset routes", () => {
  it.each([
    [
      "POST /api/asset",
      () =>
        postAsset(
          request({ ...assetBody, warrantyExpires: "31.12.2027" }, "POST"),
        ),
      "Warranty expiry",
    ],
    [
      "PUT /api/asset",
      () => putAsset(request({ assetid: ID, purchasedate: "31.12.2027" })),
      "Purchase date",
    ],
    [
      "POST /api/asset/addAsset",
      () =>
        addAsset(request({ ...assetBody, purchasedate: "2027-13-45" }, "POST")),
      "Purchase date",
    ],
    [
      "POST /api/asset/checkout",
      () =>
        checkOut(
          request(
            { assetId: ID, checkedOutTo: ID, expectedReturn: "soon" },
            "POST",
          ),
        ),
      "Expected return date",
    ],
    [
      "POST /api/asset/checkout/bulk",
      () =>
        bulkCheckOut(
          request(
            { assetIds: [ID], checkedOutTo: ID, expectedReturn: "soon" },
            "POST",
          ),
        ),
      "Expected return date",
    ],
  ])("%s answers 400 with a sentence", async (_, send, label) => {
    const { status, body } = await parseResponse<{ error: string }>(
      await send(),
    );
    expect(status).toBe(400);
    expect(body.error).toBe(`${label} must be a date in the format YYYY-MM-DD`);
  });

  it.each(["2027-12-31", "2027-12-31T10:00:00.000Z", "", null])(
    "PUT /api/asset accepts %s",
    async (purchasedate) => {
      const res = await putAsset(request({ assetid: ID, purchasedate }));
      expect(res.status).toBe(200);
    },
  );
});
