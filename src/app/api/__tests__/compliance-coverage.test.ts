import { describe, it, expect, vi, beforeEach } from "vitest";
import { parseResponse } from "../../../../tests/setup/test-helpers";

vi.mock("@/lib/prisma");
vi.mock("@/lib/api-auth");
vi.mock("@/lib/logger");
vi.mock("@/lib/gdpr-settings", () => ({
  getGDPRSettings: vi.fn().mockResolvedValue({ updatedAt: null }),
}));

import { GET } from "@/app/api/admin/compliance/route";
import { requireApiAdmin } from "@/lib/api-auth";
import prisma from "@/lib/prisma";

const db = vi.mocked(prisma, true);
const ORG = "org-uuid-001";

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireApiAdmin).mockResolvedValue({
    id: "admin",
    organizationId: ORG,
  } as never);
});

describe("audit coverage", () => {
  it("counts only items of the inventory that have an entry", async () => {
    // Two assets, one of them audited; the log also names a deleted asset.
    db.asset.count.mockImplementation((async (args: {
      where: { assetid?: unknown };
    }) => (args.where.assetid ? 1 : 2)) as never);
    db.audit_logs.findMany.mockResolvedValue([
      { entityId: "asset-1" },
      { entityId: "deleted-asset" },
    ] as never);

    const { body } = await parseResponse<{ auditCoverage: object }>(
      await GET(),
    );

    expect(body.auditCoverage).toMatchObject({
      totalEntities: 2,
      auditedEntities: 1,
      coveragePercent: 50,
    });
    expect(db.audit_logs.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          entity: {
            in: ["asset", "accessory", "license", "licence", "consumable"],
          },
        }),
      }),
    );
    expect(db.asset.count).toHaveBeenCalledWith({
      where: {
        organizationId: ORG,
        assetid: { in: ["asset-1", "deleted-asset"] },
      },
    });
  });
});
