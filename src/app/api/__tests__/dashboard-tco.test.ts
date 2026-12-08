import { describe, it, expect, vi, beforeEach } from "vitest";
import { parseResponse } from "../../../../tests/setup/test-helpers";

vi.mock("@/lib/prisma");
vi.mock("@/lib/api-auth");
vi.mock("@/lib/logger");
vi.mock("@/lib/cache", () => ({
  cached: vi.fn(async (_key: string, fetcher: () => Promise<unknown>) =>
    fetcher(),
  ),
}));
vi.mock("@/lib/organization-context", () => ({
  getOrganizationContext: vi.fn(),
  scopeToOrganization: (where: object, organizationId?: string | null) => ({
    ...where,
    organizationId: organizationId ?? null,
  }),
}));

import { GET } from "@/app/api/dashboard/tco/route";
import prisma from "@/lib/prisma";
import { cached } from "@/lib/cache";
import { requireFeature } from "@/lib/api-auth";
import { getOrganizationContext } from "@/lib/organization-context";
import { EntitlementError } from "@/lib/errors";

const mockPrisma = vi.mocked(prisma, true);

const ORG = "org-uuid-001";

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireFeature).mockResolvedValue(undefined);
  vi.mocked(getOrganizationContext).mockResolvedValue({
    organization: { id: ORG },
  } as never);
  mockPrisma.licence.aggregate.mockResolvedValue({
    _sum: { purchaseprice: null },
  } as never);
});

describe("GET /api/dashboard/tco feature gate", () => {
  it("answers the summary when the feature is granted", async () => {
    const { status, body } = await parseResponse<{ grandTotal: number }>(
      await GET(),
    );

    expect(status).toBe(200);
    expect(body.grandTotal).toBe(0);
    expect(requireFeature).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: ORG }),
      "tco_dashboard",
    );
    expect(cached).toHaveBeenCalledWith(
      `tco_dashboard:${ORG}`,
      expect.any(Function),
      expect.any(Number),
    );
  });

  it("denies before the per-organization cache is read", async () => {
    vi.mocked(requireFeature).mockRejectedValueOnce(
      new EntitlementError("tco_dashboard"),
    );

    const { status, body } = await parseResponse<{
      code: string;
      feature: string;
    }>(await GET());

    expect(status).toBe(403);
    expect(body).toMatchObject({
      code: "feature_not_entitled",
      feature: "tco_dashboard",
    });
    expect(cached).not.toHaveBeenCalled();
    expect(mockPrisma.asset.groupBy).not.toHaveBeenCalled();
  });

  it("runs the gate before the cache lookup", async () => {
    await GET();

    const gate = vi.mocked(requireFeature).mock.invocationCallOrder[0];
    const lookup = vi.mocked(cached).mock.invocationCallOrder[0];
    expect(gate).toBeLessThan(lookup);
  });
});
