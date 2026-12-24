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
vi.mock("@/lib/audit-log", () => ({
  createAuditLog: vi.fn(),
  AUDIT_ACTIONS: { DELETE: "DELETE" },
  AUDIT_ENTITIES: {},
}));
vi.mock("@/lib/organization-context", () => ({
  getOrganizationContext: vi
    .fn()
    .mockResolvedValue({ organization: { id: "org-uuid-001" } }),
  scopeToOrganization: (where: object) => where,
}));

import { DELETE as deleteAsset } from "@/app/api/asset/deleteAsset/route";
import { DELETE as deleteComponentCategory } from "@/app/api/componentCategory/route";
import { DELETE as deleteAssetCategory } from "@/app/api/assetCategory/route";
import { DELETE as deleteLocation } from "@/app/api/location/route";
import { DELETE as deleteManufacturer } from "@/app/api/manufacturer/route";
import { DELETE as deleteSupplier } from "@/app/api/supplier/route";
import { DELETE as deleteStatusType } from "@/app/api/statusType/route";
import { DELETE as deleteModel } from "@/app/api/model/route";
import prisma from "@/lib/prisma";

const mockPrisma = vi.mocked(prisma, true);
const ID = "11111111-1111-4111-8111-111111111111";

const remove = async (
  handler: (req: never) => Promise<Response>,
  body: Record<string, string>,
) =>
  parseResponse<{ error?: string }>(
    await handler(
      createMockRequest("/api/x", { method: "DELETE", body }) as never,
    ),
  );

beforeEach(() => {
  vi.clearAllMocks();
});

describe("DELETE /api/componentCategory", () => {
  beforeEach(() => {
    mockPrisma.componentCategory.findFirst.mockResolvedValue({
      name: "RAM",
    } as never);
  });

  it("refuses a category that still has components", async () => {
    mockPrisma.component.findFirst.mockResolvedValue({ id: "c" } as never);
    const { status, body } = await remove(deleteComponentCategory, { id: ID });
    expect(status).toBe(409);
    expect(body.error).toBe(
      "Category is still in use. Reassign its items first.",
    );
    expect(mockPrisma.componentCategory.delete).not.toHaveBeenCalled();
  });

  it("deletes an unused category", async () => {
    mockPrisma.component.findFirst.mockResolvedValue(null);
    const { status } = await remove(deleteComponentCategory, { id: ID });
    expect(status).toBe(200);
    expect(mockPrisma.componentCategory.delete).toHaveBeenCalled();
  });
});

const lookups = [
  ["location", deleteLocation, "locationid", "location"],
  ["manufacturer", deleteManufacturer, "manufacturerid", "manufacturer"],
  ["supplier", deleteSupplier, "supplierid", "supplier"],
  ["statusType", deleteStatusType, "statustypeid", "status type"],
  ["model", deleteModel, "modelid", "model"],
] as const;

describe.each(lookups)(
  "DELETE /api/%s used by an asset template",
  (model, handler, idField, label) => {
    it("answers 409 and keeps the record", async () => {
      mockPrisma[model].findFirst.mockResolvedValue({} as never);
      mockPrisma.assetTemplate.count.mockResolvedValue(1);
      const { status, body } = await remove(handler as never, {
        [idField]: ID,
      });
      expect(status).toBe(409);
      expect(body.error).toBe(
        `Cannot delete: 1 asset template(s) still reference this ${label}`,
      );
      expect(mockPrisma[model].delete).not.toHaveBeenCalled();
      expect(mockPrisma.assetTemplate.count).toHaveBeenCalledWith({
        where: { [idField]: ID },
      });
      mockPrisma.assetTemplate.count.mockResolvedValue(0);
    });
  },
);

describe("DELETE /api/assetCategory used by an asset template", () => {
  it("answers 409", async () => {
    mockPrisma.assetCategoryType.findFirst.mockResolvedValue({} as never);
    mockPrisma.assetTemplate.findFirst.mockResolvedValue({ id: "t" } as never);
    const { status, body } = await remove(deleteAssetCategory, {
      assetcategorytypeid: ID,
    });
    expect(status).toBe(409);
    expect(body.error).toMatch(/asset template/);
    expect(mockPrisma.assetCategoryType.delete).not.toHaveBeenCalled();
  });
});

describe("DELETE /api/location with assets checked out to it", () => {
  it("answers 409 while a check-out is open", async () => {
    mockPrisma.location.findFirst.mockResolvedValue({} as never);
    mockPrisma.assetCheckout.count.mockResolvedValue(2);
    const { status, body } = await remove(deleteLocation, { locationid: ID });
    expect(status).toBe(409);
    expect(body.error).toBe(
      "Cannot delete: 2 checked-out asset(s) still reference this location",
    );
    expect(mockPrisma.assetCheckout.count).toHaveBeenCalledWith({
      where: {
        checkedOutToLocationId: ID,
        status: { in: ["checked_out", "overdue"] },
      },
    });
  });
});

describe("DELETE /api/supplier named in procurement", () => {
  it.each([
    ["purchaseOrder", "1 purchase order(s)"],
    ["purchaseRequestItem", "1 purchase request line(s)"],
  ] as const)("answers 409 for a %s", async (model, named) => {
    mockPrisma.supplier.findFirst.mockResolvedValue({} as never);
    mockPrisma[model].count.mockResolvedValueOnce(1);
    const { status, body } = await remove(deleteSupplier, { supplierid: ID });
    expect(status).toBe(409);
    expect(body.error).toBe(
      `Cannot delete: ${named} still reference this supplier`,
    );
    expect(mockPrisma[model].count).toHaveBeenCalledWith({
      where: { supplierId: ID },
    });
    expect(mockPrisma.supplier.delete).not.toHaveBeenCalled();
  });
});

describe("DELETE /api/location with sub-locations", () => {
  it("answers 409", async () => {
    mockPrisma.location.findFirst.mockResolvedValue({} as never);
    mockPrisma.assetCheckout.count.mockResolvedValue(0);
    mockPrisma.location.count.mockResolvedValueOnce(2);
    const { status, body } = await remove(deleteLocation, { locationid: ID });
    expect(status).toBe(409);
    expect(body.error).toBe(
      "Cannot delete: 2 sub-location(s) still reference this location",
    );
    expect(mockPrisma.location.count).toHaveBeenCalledWith({
      where: { parentId: ID },
    });
    expect(mockPrisma.location.delete).not.toHaveBeenCalled();
  });
});

describe("DELETE /api/asset/deleteAsset after another delete took it", () => {
  it("answers 404", async () => {
    mockPrisma.asset.findFirst.mockResolvedValue({
      assetid: ID,
      organizationId: "org-uuid-001",
    } as never);
    // The row lock finds nothing any more.
    mockPrisma.$queryRaw.mockResolvedValue([]);

    const { status, body } = await remove(deleteAsset, { assetId: ID });

    expect(status).toBe(404);
    expect(body.error).toBe("Asset not found");
    expect(mockPrisma.asset.delete).not.toHaveBeenCalled();
  });
});
