import { describe, it, expect, vi, beforeEach } from "vitest";
import { createMockRequest } from "../../../../tests/setup/test-helpers";

vi.mock("@/lib/prisma");
vi.mock("@/lib/api-auth");
vi.mock("@/lib/logger");
vi.mock("@/lib/webhooks", () => ({
  triggerWebhook: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/organization-context", () => ({
  getOrganizationContext: vi
    .fn()
    .mockResolvedValue({ organization: { id: "org-uuid-001" } }),
  scopeToOrganization: (where: object, organizationId: string) => ({
    ...where,
    organizationId,
  }),
}));
vi.mock("@/lib/org-references", () => ({
  findForeignReference: vi.fn().mockResolvedValue(null),
  foreignReferenceError: vi.fn(),
}));

import { POST } from "@/app/api/audits/[id]/scan/route";
import { PUT } from "@/app/api/audits/[id]/route";
import prisma from "@/lib/prisma";

const mockPrisma = vi.mocked(prisma, true);
const ASSET = "11111111-1111-4111-8111-111111111111";
const LOCATION = "22222222-2222-4222-8222-222222222222";
const params = { params: Promise.resolve({ id: "c-1" }) };

const scan = (body: Record<string, unknown>) =>
  POST(
    createMockRequest("/api/audits/c-1/scan", { method: "POST", body }),
    params,
  );

beforeEach(() => {
  vi.clearAllMocks();
  mockPrisma.auditCampaign.findFirst.mockResolvedValue({
    id: "c-1",
    status: "active",
  } as never);
  mockPrisma.auditCampaign.updateMany.mockResolvedValue({ count: 1 });
});

describe("POST /api/audits/[id]/scan", () => {
  it("stores where a moved asset was found", async () => {
    const res = await scan({
      assetId: ASSET,
      status: "moved",
      locationId: LOCATION,
    });

    expect(res.status).toBe(200);
    expect(mockPrisma.auditEntry.upsert.mock.calls[0][0].update).toMatchObject({
      status: "moved",
      locationId: LOCATION,
    });
  });

  it("changes nothing once the campaign was completed meanwhile", async () => {
    mockPrisma.auditCampaign.updateMany.mockResolvedValue({ count: 0 });

    const res = await scan({ assetId: ASSET, status: "found" });

    expect(res.status).toBe(400);
    expect(mockPrisma.auditEntry.upsert).not.toHaveBeenCalled();
  });
});

describe("PUT /api/audits/[id] on a completed campaign", () => {
  it("is refused", async () => {
    mockPrisma.auditCampaign.findFirst.mockResolvedValue({
      id: "c-1",
      status: "completed",
      scopeType: "all",
      scopeId: null,
    } as never);

    const res = await PUT(
      createMockRequest("/api/audits/c-1", {
        method: "PUT",
        body: { name: "Other" },
      }),
      params,
    );

    expect(res.status).toBe(409);
    expect(mockPrisma.auditCampaign.update).not.toHaveBeenCalled();
  });
});

describe("the name an audit entry keeps", () => {
  it("stores name and tag of the scanned asset", async () => {
    mockPrisma.asset.findFirst.mockResolvedValue({
      assetname: "Laptop",
      assettag: "T-1",
    } as never);

    await scan({ assetId: ASSET });

    expect(mockPrisma.auditEntry.upsert.mock.calls[0][0].create).toMatchObject({
      assetName: "Laptop",
      assetTag: "T-1",
    });
  });
});
