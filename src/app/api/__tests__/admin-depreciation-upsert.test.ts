import { describe, it, expect, vi, beforeEach } from "vitest";
import { createMockRequest } from "../../../../tests/setup/test-helpers";

vi.mock("@/lib/prisma");
vi.mock("@/lib/api-auth");
vi.mock("@/lib/logger");
vi.mock("@/lib/cache", () => ({
  invalidateCacheByPrefix: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/audit-log", () => ({
  createAuditLog: vi.fn(),
  AUDIT_ACTIONS: { UPDATE: "UPDATE" },
  AUDIT_ENTITIES: { DEPRECIATION_SETTINGS: "depreciation_settings" },
}));
vi.mock("@/lib/organization-context", () => ({
  getOrganizationContext: vi.fn(),
}));

import { PUT } from "@/app/api/admin/depreciation/route";
import prisma from "@/lib/prisma";
import { getOrganizationContext } from "@/lib/organization-context";
import { invalidateCacheByPrefix } from "@/lib/cache";

const mockPrisma = vi.mocked(prisma, true);
const ORG = "org-uuid-001";
const CATEGORY = "22222222-2222-4222-8222-222222222222";

const body = {
  categoryId: CATEGORY,
  method: "straight_line",
  usefulLifeYears: 3,
  salvagePercent: 12.5,
};

const put = (payload: Record<string, unknown> = body) =>
  PUT(
    createMockRequest("/api/admin/depreciation", {
      method: "PUT",
      body: payload,
    }),
  );

describe("PUT /api/admin/depreciation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getOrganizationContext).mockResolvedValue({
      organization: { id: ORG },
    } as never);
    mockPrisma.assetCategoryType.findFirst.mockResolvedValue({
      assetcategorytypeid: CATEGORY,
    } as never);
    mockPrisma.depreciation_settings.upsert.mockResolvedValue({
      id: "s1",
      ...body,
    } as never);
  });

  it("creates or changes the setting of a category of the organization", async () => {
    const res = await put();

    expect(res.status).toBe(200);
    expect(mockPrisma.assetCategoryType.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { assetcategorytypeid: CATEGORY, organizationId: ORG },
      }),
    );
    expect(mockPrisma.depreciation_settings.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          categoryId: CATEGORY,
          assetCategoryType: { organizationId: ORG },
        },
        create: expect.objectContaining({
          categoryId: CATEGORY,
          usefulLifeYears: 3,
          salvagePercent: 12.5,
        }),
      }),
    );
    expect(invalidateCacheByPrefix).toHaveBeenCalledWith("tco_dashboard");
    expect(invalidateCacheByPrefix).toHaveBeenCalledWith(
      "health_score_dashboard",
    );
  });

  it("changes the setting that a parallel first save has just created", async () => {
    mockPrisma.depreciation_settings.upsert.mockRejectedValueOnce(
      Object.assign(new Error("Unique constraint failed"), { code: "P2002" }),
    );

    const res = await put();

    expect(res.status).toBe(200);
    const [first, second] = mockPrisma.depreciation_settings.upsert.mock.calls;
    expect(second).toEqual(first);
  });

  it("answers 404 for a category of another organization", async () => {
    mockPrisma.assetCategoryType.findFirst.mockResolvedValue(null);

    const res = await put();

    expect(res.status).toBe(404);
    expect(mockPrisma.depreciation_settings.upsert).not.toHaveBeenCalled();
  });

  it("answers 404 without an organization, without querying", async () => {
    vi.mocked(getOrganizationContext).mockResolvedValue({
      organization: null,
    } as never);

    const res = await put();

    expect(res.status).toBe(404);
    expect(mockPrisma.assetCategoryType.findFirst).not.toHaveBeenCalled();
  });

  it.each([
    ["usefulLifeYears", 0],
    ["usefulLifeYears", 2.5],
    ["usefulLifeYears", 51],
    ["salvagePercent", -1],
    ["salvagePercent", 101],
    ["method", "none"],
  ])("refuses %s of %s with a sentence", async (field, value) => {
    const res = await put({ ...body, [field]: value });

    expect(res.status).toBe(400);
    expect(mockPrisma.depreciation_settings.upsert).not.toHaveBeenCalled();
  });
});
