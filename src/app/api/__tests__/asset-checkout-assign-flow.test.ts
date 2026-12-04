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
  createAuditLog: vi.fn().mockResolvedValue(undefined),
  AUDIT_ACTIONS: { CREATE: "CREATE", UPDATE: "UPDATE" },
  AUDIT_ENTITIES: { ASSET: "ASSET" },
}));
vi.mock("@/lib/webhooks", () => ({
  triggerWebhook: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/integrations/slack-teams", () => ({
  notifyIntegrations: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/organization-context", () => ({
  getOrganizationContext: vi.fn().mockResolvedValue({
    organization: { id: "org-uuid-001" },
  }),
  scopeToOrganization: (where: object, organizationId?: string | null) => ({
    ...where,
    organizationId: organizationId ?? null,
  }),
}));

import { POST as checkout } from "@/app/api/asset/checkout/route";
import { POST as bulkCheckout } from "@/app/api/asset/checkout/bulk/route";
import { PUT as checkin } from "@/app/api/asset/checkout/[id]/route";
import { POST as assign } from "@/app/api/userAssets/assign/route";
import { DELETE as unassign } from "@/app/api/userAssets/unassign/route";
import prisma from "@/lib/prisma";
import { requireApiAdmin, requirePermission } from "@/lib/api-auth";
import { invalidateCacheByPrefix } from "@/lib/cache";
import { triggerWebhook } from "@/lib/webhooks";
import { createAuditLog } from "@/lib/audit-log";
import { notifyIntegrations } from "@/lib/integrations/slack-teams";

const mockPrisma = vi.mocked(prisma, true);

const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ASSET_A = uuid(1);
const ASSET_B = uuid(2);
const USER = uuid(3);
const OTHER = uuid(4);
const ACTOR = uuid(5);
const ORG = "org-uuid-001";

const assetRow = (assetid: string) => ({
  assetid,
  assetname: `Asset ${assetid.slice(-2)}`,
  assettag: `T-${assetid.slice(-2)}`,
  organizationId: ORG,
});

const withStatus = (name: string) => ({ statusType: { statustypename: name } });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requirePermission).mockResolvedValue({
    id: ACTOR,
    organizationId: ORG,
  } as never);
  vi.mocked(requireApiAdmin).mockResolvedValue({
    id: ACTOR,
    organizationId: ORG,
  } as never);
  // Row lock finds the asset; the asset is available, the user active.
  mockPrisma.$queryRaw.mockResolvedValue([{}]);
  mockPrisma.asset.findFirst.mockResolvedValue({
    ...assetRow(ASSET_A),
    ...withStatus("Available"),
  } as never);
  mockPrisma.user.findFirst.mockResolvedValue({
    userid: USER,
    firstname: "A",
    lastname: "B",
    isActive: true,
  } as never);
  mockPrisma.assetCheckout.findFirst.mockResolvedValue(null);
  mockPrisma.assetCheckout.create.mockResolvedValue({
    id: "co-1",
    assetId: ASSET_A,
  } as never);
  mockPrisma.userAssets.findFirst.mockResolvedValue(null);
  mockPrisma.userAssets.create.mockResolvedValue({
    userassetsid: "ua-1",
    userid: USER,
  } as never);
  mockPrisma.userAssets.deleteMany.mockResolvedValue({ count: 1 } as never);
  mockPrisma.assetReservation.findFirst.mockResolvedValue(null);
  mockPrisma.statusType.findFirst.mockImplementation((async (args: {
    where: { statustypename: { equals: string } };
  }) => ({
    statustypeid: `status-${args.where.statustypename.equals}`,
  })) as never);
});

const postCheckout = () =>
  checkout(
    createMockRequest("/api/asset/checkout", {
      method: "POST",
      body: {
        assetId: ASSET_A,
        checkedOutToType: "user",
        checkedOutTo: USER,
      },
    }),
  );

const postAssign = () =>
  assign(
    createMockRequest("/api/userAssets/assign", {
      method: "POST",
      body: { assetId: ASSET_A, userId: USER },
    }),
  );

describe("POST /api/asset/checkout", () => {
  it("assigns the asset and sets it to Active", async () => {
    const res = await postCheckout();
    expect(res.status).toBe(201);
    expect(mockPrisma.userAssets.create).toHaveBeenCalledWith({
      data: { assetid: ASSET_A, userid: USER, creation_date: expect.any(Date) },
    });
    expect(mockPrisma.asset.update).toHaveBeenCalledWith({
      where: { assetid: ASSET_A },
      data: { statustypeid: "status-Active" },
    });
    expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1);
    expect(vi.mocked(invalidateCacheByPrefix).mock.calls.flat()).toEqual(
      expect.arrayContaining(["assets_all", "user_assets_all"]),
    );
  });

  it.each(["Retired", "Disposed", "Lost/Stolen", "Out for Repair", "Archived"])(
    "refuses an asset in status %s with 409",
    async (name) => {
      mockPrisma.asset.findFirst.mockResolvedValue({
        ...assetRow(ASSET_A),
        ...withStatus(name),
      } as never);
      const { status, body } = await parseResponse<{ error: string }>(
        await postCheckout(),
      );
      expect(status).toBe(409);
      expect(body.error).toMatch(/not available/);
      expect(mockPrisma.assetCheckout.create).not.toHaveBeenCalled();
      expect(mockPrisma.asset.update).not.toHaveBeenCalled();
      expect(triggerWebhook).not.toHaveBeenCalled();
    },
  );

  it("refuses a deactivated user with 409", async () => {
    mockPrisma.user.findFirst.mockResolvedValue({
      userid: USER,
      firstname: "A",
      lastname: "B",
      isActive: false,
    } as never);
    const { status, body } = await parseResponse<{ error: string }>(
      await postCheckout(),
    );
    expect(status).toBe(409);
    expect(body.error).toMatch(/deactivated/);
    expect(mockPrisma.assetCheckout.create).not.toHaveBeenCalled();
  });

  it("refuses an asset held by someone else with 409", async () => {
    mockPrisma.userAssets.findFirst.mockResolvedValue({
      userassetsid: "ua-0",
      userid: OTHER,
    } as never);
    const { status } = await parseResponse(await postCheckout());
    expect(status).toBe(409);
    expect(mockPrisma.assetCheckout.create).not.toHaveBeenCalled();
  });

  it("refuses an asset reserved by another user today with 409", async () => {
    mockPrisma.assetReservation.findFirst.mockResolvedValue({
      id: "r-1",
    } as never);
    const { status, body } = await parseResponse<{ error: string }>(
      await postCheckout(),
    );
    expect(status).toBe(409);
    expect(body.error).toMatch(/reserved/);
  });

  it("returns 404 when the asset is not found in the organisation", async () => {
    mockPrisma.$queryRaw.mockResolvedValue([]);
    const { status, body } = await parseResponse<{ error: string }>(
      await postCheckout(),
    );
    expect(status).toBe(404);
    expect(body.error).toBe("Asset not found");
  });

  it("succeeds again for an asset the same user already holds", async () => {
    mockPrisma.assetCheckout.findFirst.mockResolvedValue({
      id: "co-0",
      assetId: ASSET_A,
      checkedOutTo: USER,
    } as never);
    mockPrisma.userAssets.findFirst.mockResolvedValue({
      userassetsid: "ua-0",
      userid: USER,
    } as never);
    const { status, body } = await parseResponse<{ id: string }>(
      await postCheckout(),
    );
    expect(status).toBe(201);
    expect(body.id).toBe("co-0");
    expect(mockPrisma.assetCheckout.create).not.toHaveBeenCalled();
    expect(mockPrisma.userAssets.create).not.toHaveBeenCalled();
    // Nothing happened, so nothing is audited, announced or notified.
    expect(createAuditLog).not.toHaveBeenCalled();
    expect(triggerWebhook).not.toHaveBeenCalled();
    expect(notifyIntegrations).not.toHaveBeenCalled();
  });
});

describe("POST /api/asset/checkout/bulk", () => {
  const postBulk = (assetIds: string[]) =>
    bulkCheckout(
      createMockRequest("/api/asset/checkout/bulk", {
        method: "POST",
        body: { assetIds, checkedOutToType: "user", checkedOutTo: USER },
      }),
    );

  it("rejects more than 100 assets with 400", async () => {
    const ids = Array.from({ length: 101 }, (_, i) => uuid(1000 + i));
    const res = await postBulk(ids);
    expect(res.status).toBe(400);
    expect(mockPrisma.$transaction).not.toHaveBeenCalled();
  });

  it("runs the batch with an explicit transaction timeout", async () => {
    mockPrisma.asset.findMany.mockResolvedValue([assetRow(ASSET_A)] as never);
    await postBulk([ASSET_A]);
    expect(mockPrisma.$transaction).toHaveBeenCalledWith(
      expect.any(Function),
      expect.objectContaining({ timeout: 20_000 }),
    );
  });

  it("writes no audit entry or webhook when every asset is already held by the user", async () => {
    mockPrisma.asset.findMany.mockResolvedValue([assetRow(ASSET_A)] as never);
    mockPrisma.assetCheckout.findFirst.mockResolvedValue({
      id: "co-0",
      assetId: ASSET_A,
      checkedOutTo: USER,
    } as never);
    mockPrisma.userAssets.findFirst.mockResolvedValue({
      userassetsid: "ua-0",
      userid: USER,
    } as never);
    const res = await postBulk([ASSET_A]);
    expect(res.status).toBe(201);
    expect(createAuditLog).not.toHaveBeenCalled();
    expect(triggerWebhook).not.toHaveBeenCalled();
    expect(notifyIntegrations).not.toHaveBeenCalled();
  });

  it("refuses one asset and still checks out the others", async () => {
    mockPrisma.asset.findMany.mockResolvedValue([
      assetRow(ASSET_A),
      assetRow(ASSET_B),
    ] as never);
    mockPrisma.asset.findFirst.mockImplementation((async (args: {
      where: { assetid: string };
    }) => ({
      ...assetRow(args.where.assetid),
      ...withStatus(args.where.assetid === ASSET_A ? "Retired" : "Available"),
    })) as never);
    mockPrisma.assetCheckout.create.mockResolvedValue({
      id: "co-2",
      assetId: ASSET_B,
    } as never);

    const { status, body } = await parseResponse<{
      success: { assetId: string }[];
      failed: { assetId: string; code: string; reason: string }[];
    }>(
      await bulkCheckout(
        createMockRequest("/api/asset/checkout/bulk", {
          method: "POST",
          body: {
            assetIds: [ASSET_A, ASSET_B],
            checkedOutToType: "user",
            checkedOutTo: USER,
          },
        }),
      ),
    );

    expect(status).toBe(201);
    expect(body.success.map((c) => c.assetId)).toEqual([ASSET_B]);
    expect(body.failed).toEqual([
      {
        assetId: ASSET_A,
        code: "blocked_status",
        reason: expect.stringMatching(/not available/),
      },
    ]);
    expect(mockPrisma.userAssets.create).toHaveBeenCalledTimes(1);
  });

  it("returns 409 with the per-asset refusals when none can be checked out", async () => {
    mockPrisma.asset.findMany.mockResolvedValue([assetRow(ASSET_A)] as never);
    mockPrisma.asset.findFirst.mockResolvedValue({
      ...assetRow(ASSET_A),
      ...withStatus("Retired"),
    } as never);
    const { status, body } = await parseResponse<{
      error: string;
      failed: { code: string }[];
    }>(
      await bulkCheckout(
        createMockRequest("/api/asset/checkout/bulk", {
          method: "POST",
          body: {
            assetIds: [ASSET_A],
            checkedOutToType: "user",
            checkedOutTo: USER,
          },
        }),
      ),
    );
    expect(status).toBe(409);
    expect(body.failed).toEqual([
      expect.objectContaining({ code: "blocked_status" }),
    ]);
  });
});

describe("PUT /api/asset/checkout/[id] check-in", () => {
  it("closes the checkout, removes the assignment and sets Available", async () => {
    mockPrisma.assetCheckout.findUnique.mockResolvedValue({
      id: "co-1",
      assetId: ASSET_A,
      status: "checked_out",
      checkedOutToType: "user",
      asset: assetRow(ASSET_A),
    } as never);
    mockPrisma.assetCheckout.update.mockResolvedValue({
      id: "co-1",
      status: "returned",
    } as never);

    const res = await checkin(
      createMockRequest("/api/asset/checkout/co-1", { method: "PUT" }),
      { params: Promise.resolve({ id: "co-1" }) },
    );

    expect(res.status).toBe(200);
    expect(mockPrisma.userAssets.deleteMany).toHaveBeenCalledWith({
      where: { assetid: ASSET_A },
    });
    expect(mockPrisma.asset.update).toHaveBeenCalledWith({
      where: { assetid: ASSET_A },
      data: { statustypeid: "status-Available" },
    });
    // The holder's approved request ends too, so a new approval cannot collide.
    expect(mockPrisma.itemRequest.updateMany).toHaveBeenCalledWith({
      where: {
        entityType: "asset",
        entityId: ASSET_A,
        status: { in: ["approved", "return_pending"] },
      },
      data: expect.objectContaining({ status: "returned" }),
    });
  });
});

describe("POST /api/userAssets/assign", () => {
  it("leaves the same state as a check-out", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-04T10:00:00Z"));
    try {
      await assertSameStateAsCheckout();
    } finally {
      vi.useRealTimers();
    }
  });

  async function assertSameStateAsCheckout() {
    await postCheckout();
    const checkoutWrites = {
      assignment: mockPrisma.userAssets.create.mock.calls,
      status: mockPrisma.asset.update.mock.calls,
    };

    vi.clearAllMocks();
    mockPrisma.$queryRaw.mockResolvedValue([{}]);
    const res = await postAssign();

    expect(res.status).toBe(200);
    expect({
      assignment: mockPrisma.userAssets.create.mock.calls,
      status: mockPrisma.asset.update.mock.calls,
    }).toEqual(checkoutWrites);
    expect(mockPrisma.assetCheckout.create).toHaveBeenCalledTimes(1);
  }

  it("refuses a retired asset with 409", async () => {
    mockPrisma.asset.findFirst.mockResolvedValue({
      ...assetRow(ASSET_A),
      ...withStatus("Retired"),
    } as never);
    const { status } = await parseResponse(await postAssign());
    expect(status).toBe(409);
    expect(mockPrisma.userAssets.create).not.toHaveBeenCalled();
  });

  it("refuses a deactivated user with 409", async () => {
    mockPrisma.user.findFirst.mockResolvedValue({
      userid: USER,
      isActive: false,
    } as never);
    const { status } = await parseResponse(await postAssign());
    expect(status).toBe(409);
  });

  it("returns 404 for an asset outside the organisation", async () => {
    mockPrisma.asset.findFirst.mockResolvedValue(null);
    const { status } = await parseResponse(await postAssign());
    expect(status).toBe(404);
  });

  it("answers an assignment to the same user as already assigned", async () => {
    mockPrisma.assetCheckout.findFirst.mockResolvedValue({
      id: "co-0",
      checkedOutTo: USER,
    } as never);
    mockPrisma.userAssets.findFirst.mockResolvedValue({
      userassetsid: "ua-0",
      userid: USER,
    } as never);
    const { status, body } = await parseResponse<{ message: string }>(
      await postAssign(),
    );
    expect(status).toBe(200);
    expect(body.message).toBe("Asset already assigned to this user");
    expect(mockPrisma.userAssets.create).not.toHaveBeenCalled();
  });

  it("moves an asset from its current holder to the new user", async () => {
    // First look: held by OTHER; after the release the asset is free.
    mockPrisma.userAssets.findFirst
      .mockResolvedValueOnce({ userassetsid: "ua-0", userid: OTHER } as never)
      .mockResolvedValue(null);
    mockPrisma.assetCheckout.findFirst.mockResolvedValue(null);

    const res = await postAssign();

    expect(res.status).toBe(200);
    expect(mockPrisma.userAssets.deleteMany).toHaveBeenCalledWith({
      where: { assetid: ASSET_A },
    });
    expect(mockPrisma.userAssets.create).toHaveBeenCalledTimes(1);
  });
});

describe("POST /api/userAssets/assign: refusal after the release", () => {
  it("rolls the release back when the second check-out is refused", async () => {
    // Held by OTHER; after the release another user's reservation blocks today.
    mockPrisma.userAssets.findFirst
      .mockResolvedValueOnce({ userassetsid: "ua-0", userid: OTHER } as never)
      .mockResolvedValue(null);
    mockPrisma.assetReservation.findFirst.mockResolvedValue({
      id: "res-1",
    } as never);
    let transactionResult: Promise<unknown> | undefined;
    mockPrisma.$transaction.mockImplementationOnce(((
      callback: (tx: unknown) => Promise<unknown>,
    ) => {
      transactionResult = callback(mockPrisma);
      return transactionResult;
    }) as never);

    const res = await postAssign();

    expect(res.status).toBe(409);
    // The release was written inside the transaction, so the callback must
    // reject for Prisma to roll it back.
    expect(mockPrisma.userAssets.deleteMany).toHaveBeenCalledTimes(1);
    await expect(transactionResult).rejects.toThrow();
    expect(mockPrisma.userAssets.create).not.toHaveBeenCalled();
  });
});

describe("DELETE /api/userAssets/unassign", () => {
  it("removes the assignment and sets the asset Available", async () => {
    const res = await unassign(
      createMockRequest("/api/userAssets/unassign", {
        method: "DELETE",
        body: { assetId: ASSET_A, userId: USER },
      }),
    );
    expect(res.status).toBe(200);
    expect(mockPrisma.userAssets.deleteMany).toHaveBeenCalledWith({
      where: { assetid: ASSET_A, userid: USER },
    });
    expect(mockPrisma.asset.update).toHaveBeenCalledWith({
      where: { assetid: ASSET_A },
      data: { statustypeid: "status-Available" },
    });
  });

  it("is fine for an asset without any assignment", async () => {
    mockPrisma.userAssets.deleteMany.mockResolvedValue({ count: 0 } as never);
    const res = await unassign(
      createMockRequest("/api/userAssets/unassign", {
        method: "DELETE",
        body: { assetId: ASSET_A, userId: USER },
      }),
    );
    expect(res.status).toBe(200);
  });
});
