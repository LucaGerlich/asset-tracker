import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { Prisma } from "@prisma/client";
import {
  createMockRequest,
  parseResponse,
} from "../../../../tests/setup/test-helpers";

vi.mock("@/lib/prisma");
vi.mock("@/lib/api-auth");
vi.mock("@/lib/logger");
vi.mock("@/lib/audit-log", () => ({
  createAuditLog: vi.fn().mockResolvedValue(undefined),
  createAuditLogWithDiff: vi.fn().mockResolvedValue(undefined),
  toRecord: (row: object) => row,
  AUDIT_ACTIONS: {
    REQUEST: "REQUEST",
    APPROVE: "APPROVE",
    REJECT: "REJECT",
    ASSIGN: "ASSIGN",
    UNASSIGN: "UNASSIGN",
  },
  AUDIT_ENTITIES: {},
}));
vi.mock("@/lib/webhooks", () => ({
  triggerWebhook: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/integrations/slack-teams", () => ({
  notifyIntegrations: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/cache", () => ({
  invalidateCacheByPrefix: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/item-lock", () => ({
  lockItem: vi.fn().mockResolvedValue(true),
}));
vi.mock("@/lib/asset-assignment", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/asset-assignment")>()),
  checkOutAsset: vi.fn(),
  checkInAsset: vi.fn(),
}));
vi.mock("@/lib/organization-context", () => ({
  getOrganizationContext: vi.fn().mockResolvedValue({
    organization: { id: "org-uuid-001" },
  }),
  scopeToOrganization: (where: object, organizationId?: string | null) => ({
    ...where,
    organizationId: organizationId ?? null,
  }),
  verifyEntityOrgOwnership: vi.fn().mockResolvedValue(true),
}));

import { POST, PUT } from "@/app/api/requests/route";
import { POST as assignLicence } from "@/app/api/licence/assign/route";
import { DELETE as unassignLicence } from "@/app/api/licence/unassign/route";
import { DELETE as unassignAccessory } from "@/app/api/userAccessoires/unassign/route";
import { DELETE as releaseSeat } from "@/app/api/licence/seats/[id]/route";
import { DELETE as deleteAccessory } from "@/app/api/accessories/deleteAccessory/route";
import { DELETE as deleteConsumable } from "@/app/api/consumable/route";
import {
  DELETE as deleteLicence,
  PUT as updateLicence,
} from "@/app/api/licence/route";
import { PUT as reassignAsset } from "@/app/api/userAssets/update/route";
import prisma from "@/lib/prisma";
import {
  hasEffectivePermission,
  requireApiAdmin,
  requireApiAuth,
  requirePermission,
} from "@/lib/api-auth";
import { checkInAsset, checkOutAsset } from "@/lib/asset-assignment";
import { createAuditLog } from "@/lib/audit-log";
import { lockItem } from "@/lib/item-lock";
import { invalidateCacheByPrefix } from "@/lib/cache";

const mockPrisma = vi.mocked(prisma, true);

const ORG = "org-uuid-001";
const admin = {
  id: "admin-1",
  isAdmin: true,
  organizationId: ORG,
  orgStatus: "active" as const,
};
const assetManager = { ...admin, id: "manager-1", isAdmin: false };
const member = {
  ...admin,
  id: "aaaaaaaa-aaaa-4aaa-8aaa-000000000001",
  isAdmin: false,
  canRequest: true,
};

// The default Asset Manager role: no consumable permission.
const MANAGER_PERMISSIONS = new Set<string>([
  "reservation:approve",
  "asset:assign",
  "license:assign",
  "accessory:edit",
]);

const stored = (status: string, overrides: Record<string, unknown> = {}) => ({
  id: "req-1",
  entityType: "asset",
  entityId: "cccccccc-cccc-4ccc-8ccc-000000000004",
  userId: "aaaaaaaa-aaaa-4aaa-8aaa-000000000001",
  status,
  quantity: 1,
  updatedAt: new Date(),
  ...overrides,
});

const put = (body: Record<string, unknown>) =>
  PUT(
    createMockRequest("/api/requests", {
      method: "PUT",
      body: { id: "req-1", ...body },
    }) as NextRequest,
  );

const post = (body: Record<string, unknown>) =>
  POST(
    createMockRequest("/api/requests", {
      method: "POST",
      body: {
        entityType: "asset",
        entityId: "cccccccc-cccc-4ccc-8ccc-000000000004",
        ...body,
      },
    }) as NextRequest,
  );

/** The licence is found; nobody asked for by name holds it. */
const givenLicence = (licence: object) =>
  mockPrisma.licence.findFirst.mockImplementation(((args: {
    where: { licenceduserid?: string };
  }) => Promise.resolve(args.where.licenceduserid ? null : licence)) as never);

const uniqueViolation = () =>
  new Prisma.PrismaClientKnownRequestError("unique", {
    code: "P2002",
    clientVersion: "test",
  });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireApiAuth).mockResolvedValue(member as never);
  vi.mocked(hasEffectivePermission).mockImplementation(
    async (user, permission) =>
      user.isAdmin === true ||
      (user.id === "manager-1" && MANAGER_PERMISSIONS.has(permission)),
  );
  vi.mocked(lockItem).mockResolvedValue(true);
  vi.mocked(checkOutAsset).mockResolvedValue({ ok: true } as never);
  vi.mocked(checkInAsset).mockResolvedValue({ ok: true } as never);
  mockPrisma.user.findFirst.mockResolvedValue({ isActive: true } as never);
  mockPrisma.itemRequest.findFirst.mockResolvedValue(null);
  mockPrisma.itemRequest.findMany.mockResolvedValue([]);
  mockPrisma.userAssets.findFirst.mockResolvedValue(null);
  mockPrisma.itemRequest.updateMany.mockResolvedValue({ count: 1 } as never);
  mockPrisma.itemRequest.create.mockResolvedValue({ id: "req-1" } as never);
  mockPrisma.asset.findFirst.mockResolvedValue({
    requestable: true,
    statusType: { statustypename: "Available" },
  } as never);
  mockPrisma.statusType.findFirst.mockResolvedValue({
    statustypeid: "status-1",
  } as never);
});

describe("POST /api/requests: queue and availability", () => {
  it("lets a second person queue for an asset someone else holds", async () => {
    mockPrisma.asset.findFirst.mockResolvedValue({
      requestable: true,
      statusType: { statustypename: "Active" },
    } as never);

    const res = await post({});

    expect(res.status).toBe(201);
    expect(mockPrisma.itemRequest.create).toHaveBeenCalledTimes(1);
    // The holder's "Active" status must survive the queued request.
    expect(mockPrisma.asset.update).not.toHaveBeenCalled();
  });

  it("invalidates the asset list after a pending request", async () => {
    await post({});
    expect(vi.mocked(invalidateCacheByPrefix).mock.calls.flat()).toContain(
      "assets_all",
    );
  });

  it("takes the row lock before it checks anything", async () => {
    await post({});
    expect(lockItem).toHaveBeenCalledWith(
      expect.anything(),
      "asset",
      "cccccccc-cccc-4ccc-8ccc-000000000004",
      ORG,
    );
  });

  it("answers 409 for a second open request of the same person", async () => {
    mockPrisma.itemRequest.findFirst.mockResolvedValue(
      stored("pending") as never,
    );
    const res = await post({});
    expect(res.status).toBe(409);
    expect(mockPrisma.itemRequest.create).not.toHaveBeenCalled();
  });

  it.each(["Retired", "Disposed", "Lost/Stolen", "Out for Repair", "Archived"])(
    "refuses an asset in status %s",
    async (statustypename) => {
      mockPrisma.asset.findFirst.mockResolvedValue({
        requestable: true,
        statusType: { statustypename },
      } as never);
      const res = await post({});
      expect(res.status).toBe(409);
      expect(mockPrisma.itemRequest.create).not.toHaveBeenCalled();
    },
  );

  it("refuses an item that is not requestable and not available", async () => {
    mockPrisma.asset.findFirst.mockResolvedValue({
      requestable: false,
      statusType: { statustypename: "Active" },
    } as never);
    const res = await post({});
    expect(res.status).toBe(403);
    expect(mockPrisma.itemRequest.create).not.toHaveBeenCalled();
  });

  it("refuses a consumable request beyond the free quantity", async () => {
    mockPrisma.consumable.findFirst.mockResolvedValue({ quantity: 2 } as never);
    const res = await post({
      entityType: "consumable",
      entityId: "cccccccc-cccc-4ccc-8ccc-000000000006",
      quantity: 3,
    });
    expect(res.status).toBe(409);
    expect(mockPrisma.itemRequest.create).not.toHaveBeenCalled();
  });

  it("answers 404 when the row lock finds no item", async () => {
    vi.mocked(lockItem).mockResolvedValue(false);
    const res = await post({});
    expect(res.status).toBe(404);
  });

  it("answers 409 on a unique violation instead of 500", async () => {
    mockPrisma.itemRequest.create.mockRejectedValue(uniqueViolation());
    const res = await post({});
    const { body } = await parseResponse<{ error: string }>(res);
    expect(res.status).toBe(409);
    expect(body.error).toMatch(/open request/i);
  });
});

describe("POST /api/requests: asking to return", () => {
  it("moves the approved row to return_pending without a new row", async () => {
    mockPrisma.userAssets.findFirst.mockResolvedValue({
      userassetsid: "ua-1",
    } as never);
    mockPrisma.itemRequest.findFirst
      .mockResolvedValueOnce(stored("approved") as never)
      .mockResolvedValue(stored("return_pending") as never);

    const res = await post({ status: "return_pending" });

    expect(res.status).toBe(200);
    expect(mockPrisma.itemRequest.updateMany).toHaveBeenCalledWith({
      where: { id: "req-1", status: "approved" },
      data: expect.objectContaining({ status: "return_pending" }),
    });
    expect(mockPrisma.itemRequest.create).not.toHaveBeenCalled();
  });

  it("answers 409 when the person does not hold the item", async () => {
    mockPrisma.userAssets.findFirst.mockResolvedValue(null);
    const res = await post({ status: "return_pending" });
    const { body } = await parseResponse<{ error: string }>(res);
    expect(res.status).toBe(409);
    expect(body.error).toBe("This item is not assigned to you");
    expect(mockPrisma.itemRequest.create).not.toHaveBeenCalled();
  });

  it("opens a return row for a directly assigned item", async () => {
    mockPrisma.userAssets.findFirst.mockResolvedValue({
      userassetsid: "ua-1",
    } as never);

    const res = await post({ status: "return_pending" });

    expect(res.status).toBe(200);
    expect(mockPrisma.itemRequest.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        entityId: "cccccccc-cccc-4ccc-8ccc-000000000004",
        userId: "aaaaaaaa-aaaa-4aaa-8aaa-000000000001",
        status: "return_pending",
      }),
    });
  });

  it("refuses a former holder and closes their old request", async () => {
    mockPrisma.itemRequest.findMany.mockResolvedValue([
      { userId: "aaaaaaaa-aaaa-4aaa-8aaa-000000000001" },
    ] as never);

    const res = await post({ status: "return_pending" });

    expect(res.status).toBe(409);
    expect(mockPrisma.itemRequest.updateMany).toHaveBeenCalledWith({
      where: {
        entityType: "asset",
        entityId: "cccccccc-cccc-4ccc-8ccc-000000000004",
        userId: "aaaaaaaa-aaaa-4aaa-8aaa-000000000001",
        status: { in: ["approved", "return_pending"] },
      },
      data: expect.objectContaining({ status: "returned" }),
    });
    expect(mockPrisma.itemRequest.create).not.toHaveBeenCalled();
  });

  it("clears the old holder's request out of the new holder's way", async () => {
    mockPrisma.itemRequest.findMany.mockResolvedValue([
      { userId: "aaaaaaaa-aaaa-4aaa-8aaa-000000000002" },
    ] as never);
    mockPrisma.userAssets.findFirst.mockImplementation((async (args: {
      where: { userid: string };
    }) =>
      args.where.userid === "aaaaaaaa-aaaa-4aaa-8aaa-000000000001"
        ? { userassetsid: "ua-1" }
        : null) as never);

    const res = await post({ status: "return_pending" });

    expect(res.status).toBe(200);
    expect(mockPrisma.itemRequest.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({
        userId: "aaaaaaaa-aaaa-4aaa-8aaa-000000000002",
      }),
      data: expect.objectContaining({ status: "returned" }),
    });
    expect(mockPrisma.itemRequest.create).toHaveBeenCalled();
  });

  it("ends a waiting request and opens a return row for a held item", async () => {
    mockPrisma.userAssets.findFirst.mockResolvedValue({
      userassetsid: "ua-1",
    } as never);
    mockPrisma.itemRequest.findFirst.mockResolvedValue(
      stored("pending") as never,
    );

    const res = await post({ status: "return_pending" });

    expect(res.status).toBe(200);
    expect(mockPrisma.itemRequest.updateMany).toHaveBeenCalledWith({
      where: { id: "req-1", status: "pending" },
      data: expect.objectContaining({ status: "cancelled" }),
    });
    expect(mockPrisma.itemRequest.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ status: "return_pending" }),
    });
  });

  it("has nothing to return for a consumable", async () => {
    const res = await post({
      entityType: "consumable",
      entityId: "cccccccc-cccc-4ccc-8ccc-000000000006",
      status: "return_pending",
    });
    expect(res.status).toBe(409);
    expect(mockPrisma.itemRequest.create).not.toHaveBeenCalled();
    expect(mockPrisma.itemRequest.updateMany).not.toHaveBeenCalled();
  });
});

describe("PUT /api/requests: approval", () => {
  it("hands an asset out through the shared check-out after locking it", async () => {
    mockPrisma.itemRequest.findUnique.mockResolvedValue(
      stored("pending") as never,
    );
    vi.mocked(requireApiAuth).mockResolvedValue(admin as never);

    const res = await put({ status: "approved" });

    expect(res.status).toBe(200);
    expect(checkOutAsset).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        assetId: "cccccccc-cccc-4ccc-8ccc-000000000004",
        organizationId: ORG,
        actorId: "admin-1",
        target: {
          type: "user",
          userId: "aaaaaaaa-aaaa-4aaa-8aaa-000000000001",
        },
      }),
    );
    expect(vi.mocked(lockItem).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(checkOutAsset).mock.invocationCallOrder[0],
    );
    // The decision, and the hand-over for the history of the person.
    expect(
      vi.mocked(createAuditLog).mock.calls.map(([entry]) => entry.action),
    ).toEqual(["APPROVE", "ASSIGN"]);
  });

  it("answers 409 when the asset is held by someone else", async () => {
    mockPrisma.itemRequest.findUnique.mockResolvedValue(
      stored("pending") as never,
    );
    vi.mocked(requireApiAuth).mockResolvedValue(admin as never);
    vi.mocked(checkOutAsset).mockResolvedValue({
      ok: false,
      reason: "already_assigned",
      message: "Asset is already checked out",
    });

    const res = await put({ status: "approved" });
    const { body } = await parseResponse<{ error: string }>(res);

    expect(res.status).toBe(409);
    expect(body.error).toBe("Asset is already checked out");
    expect(createAuditLog).not.toHaveBeenCalled();
  });

  it("answers 409 when an accessory is already held by someone else", async () => {
    mockPrisma.itemRequest.findUnique.mockResolvedValue(
      stored("pending", {
        entityType: "accessory",
        entityId: "cccccccc-cccc-4ccc-8ccc-000000000005",
      }) as never,
    );
    vi.mocked(requireApiAuth).mockResolvedValue(admin as never);
    mockPrisma.userAccessoires.findFirst.mockResolvedValue({
      userid: "someone-else",
    } as never);

    const res = await put({ status: "approved" });

    expect(res.status).toBe(409);
    expect(mockPrisma.userAccessoires.create).not.toHaveBeenCalled();
  });

  it("answers 409 when a licence has no free seat", async () => {
    mockPrisma.itemRequest.findUnique.mockResolvedValue(
      stored("pending", {
        entityType: "licence",
        entityId: "cccccccc-cccc-4ccc-8ccc-000000000007",
      }) as never,
    );
    vi.mocked(requireApiAuth).mockResolvedValue(admin as never);
    givenLicence({ seatCount: 2, licenceduserid: "holder-1" });
    mockPrisma.licenceSeatAssignment.findMany.mockResolvedValue([
      { userId: "holder-2" },
    ] as never);

    const res = await put({ status: "approved" });

    expect(res.status).toBe(409);
    expect(mockPrisma.licence.update).not.toHaveBeenCalled();
  });

  it("assigns a licence while a seat is free", async () => {
    mockPrisma.itemRequest.findUnique.mockResolvedValue(
      stored("pending", {
        entityType: "licence",
        entityId: "cccccccc-cccc-4ccc-8ccc-000000000007",
      }) as never,
    );
    vi.mocked(requireApiAuth).mockResolvedValue(admin as never);
    givenLicence({ seatCount: 3, licenceduserid: "holder-1" });
    mockPrisma.licenceSeatAssignment.findMany.mockResolvedValue([
      { userId: "holder-2" },
    ] as never);

    mockPrisma.licenceSeatAssignment.aggregate.mockResolvedValue({
      _max: { seatNumber: 1 },
    } as never);
    mockPrisma.licenceSeatAssignment.create.mockResolvedValue({
      id: "seat-2",
      seatNumber: 2,
    } as never);

    const res = await put({ status: "approved" });

    expect(res.status).toBe(200);
    expect(mockPrisma.licenceSeatAssignment.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          licenceId: "cccccccc-cccc-4ccc-8ccc-000000000007",
          userId: "aaaaaaaa-aaaa-4aaa-8aaa-000000000001",
          assignedBy: "admin-1",
        }),
      }),
    );
    // The person who holds the licence keeps it.
    expect(mockPrisma.licence.update).not.toHaveBeenCalled();
  });

  it("answers 409 for a consumable beyond the free quantity", async () => {
    mockPrisma.itemRequest.findUnique.mockResolvedValue(
      stored("pending", {
        entityType: "consumable",
        entityId: "cccccccc-cccc-4ccc-8ccc-000000000006",
        quantity: 5,
      }) as never,
    );
    vi.mocked(requireApiAuth).mockResolvedValue(admin as never);
    mockPrisma.consumable.updateMany.mockResolvedValue({ count: 0 } as never);

    const res = await put({ status: "approved" });

    expect(res.status).toBe(409);
    expect(mockPrisma.consumable_checkouts.create).not.toHaveBeenCalled();
  });

  it("lets an Asset Manager with the approve permission approve", async () => {
    mockPrisma.itemRequest.findUnique.mockResolvedValue(
      stored("pending") as never,
    );
    vi.mocked(requireApiAuth).mockResolvedValue(assetManager as never);

    const res = await put({ status: "approved" });

    expect(res.status).toBe(200);
    expect(hasEffectivePermission).toHaveBeenCalledWith(
      assetManager,
      "reservation:approve",
    );
  });

  it("refuses an Asset Manager on an item type its role cannot hand out", async () => {
    mockPrisma.itemRequest.findUnique.mockResolvedValue(
      stored("pending", { entityType: "consumable" }) as never,
    );
    vi.mocked(requireApiAuth).mockResolvedValue(assetManager as never);

    const res = await put({ status: "approved" });

    expect(res.status).toBe(403);
    expect(mockPrisma.consumable.updateMany).not.toHaveBeenCalled();
    expect(mockPrisma.itemRequest.updateMany).not.toHaveBeenCalled();
  });

  it("lets an Asset Manager reject an item type it cannot hand out", async () => {
    mockPrisma.itemRequest.findUnique.mockResolvedValue(
      stored("pending", { entityType: "consumable" }) as never,
    );
    vi.mocked(requireApiAuth).mockResolvedValue(assetManager as never);
    const res = await put({ status: "rejected" });
    expect(res.status).toBe(200);
  });

  it("moves a cancelled return request back to approved", async () => {
    mockPrisma.itemRequest.findUnique.mockResolvedValue(
      stored("return_pending", { approvedAt: new Date() }) as never,
    );

    const res = await put({ status: "cancelled" });
    const { body } = await parseResponse<{ status: string }>(res);

    expect(res.status).toBe(200);
    expect(body.status).toBe("approved");
    expect(mockPrisma.itemRequest.updateMany).toHaveBeenCalledWith({
      where: { id: "req-1", status: "return_pending" },
      data: expect.objectContaining({ status: "approved" }),
    });
    expect(checkOutAsset).not.toHaveBeenCalled();
    expect(checkInAsset).not.toHaveBeenCalled();
  });

  it("cancels a return that never had an approval", async () => {
    mockPrisma.itemRequest.findUnique.mockResolvedValue(
      stored("return_pending", { approvedAt: null }) as never,
    );

    const { body } = await parseResponse<{ status: string }>(
      await put({ status: "cancelled" }),
    );

    expect(body.status).toBe("cancelled");
  });

  it("invalidates the asset caches after an approval", async () => {
    mockPrisma.itemRequest.findUnique.mockResolvedValue(
      stored("pending") as never,
    );
    vi.mocked(requireApiAuth).mockResolvedValue(admin as never);
    await put({ status: "approved" });
    expect(vi.mocked(invalidateCacheByPrefix).mock.calls.flat()).toEqual(
      expect.arrayContaining(["assets_all", "user_assets_all"]),
    );
  });

  it("lets an Asset Manager reject", async () => {
    mockPrisma.itemRequest.findUnique.mockResolvedValue(
      stored("pending") as never,
    );
    vi.mocked(requireApiAuth).mockResolvedValue(assetManager as never);
    const res = await put({ status: "rejected" });
    expect(res.status).toBe(200);
  });

  it("refuses a standard user", async () => {
    mockPrisma.itemRequest.findUnique.mockResolvedValue(
      stored("pending") as never,
    );
    for (const status of ["approved", "rejected", "returned"]) {
      const res = await put({ status });
      expect(res.status).toBe(403);
    }
    expect(checkOutAsset).not.toHaveBeenCalled();
  });

  it("answers 409 when the approved-holder index rejects a second approval", async () => {
    mockPrisma.itemRequest.findUnique.mockResolvedValue(
      stored("pending") as never,
    );
    vi.mocked(requireApiAuth).mockResolvedValue(admin as never);
    mockPrisma.itemRequest.updateMany.mockRejectedValue(uniqueViolation());

    const res = await put({ status: "approved" });

    expect(res.status).toBe(409);
  });
});

describe("PUT /api/requests: completing a return", () => {
  it.each(["approved", "return_pending"])(
    "closes a %s row and checks the asset in",
    async (from) => {
      mockPrisma.itemRequest.findUnique.mockResolvedValue(
        stored(from) as never,
      );
      vi.mocked(requireApiAuth).mockResolvedValue(admin as never);

      const res = await put({ status: "returned" });

      expect(res.status).toBe(200);
      expect(mockPrisma.itemRequest.updateMany).toHaveBeenCalledWith({
        where: { id: "req-1", status: from },
        data: expect.objectContaining({ status: "returned" }),
      });
      expect(checkInAsset).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          assetId: "cccccccc-cccc-4ccc-8ccc-000000000004",
          organizationId: ORG,
          userId: "aaaaaaaa-aaaa-4aaa-8aaa-000000000001",
        }),
      );
    },
  );
});

describe("PUT /api/requests: return with a waiting request", () => {
  it("sets the asset to Pending after the return", async () => {
    mockPrisma.itemRequest.findUnique.mockResolvedValue(
      stored("approved") as never,
    );
    vi.mocked(requireApiAuth).mockResolvedValue(admin as never);
    mockPrisma.itemRequest.count.mockResolvedValue(2);
    const res = await put({ status: "returned" });
    expect(res.status).toBe(200);
    expect(mockPrisma.asset.update).toHaveBeenCalledWith({
      where: { assetid: "cccccccc-cccc-4ccc-8ccc-000000000004" },
      data: expect.objectContaining({ statustypeid: "status-1" }),
    });
  });
});

describe("POST /api/requests: who is told", () => {
  it("queues a row for each active approver of the organisation, not the requester", async () => {
    mockPrisma.user.findMany.mockResolvedValue([
      { userid: "approver-1", email: "a@x", firstname: "A", lastname: "B" },
      {
        userid: "aaaaaaaa-aaaa-4aaa-8aaa-000000000001",
        email: "u@x",
        firstname: "U",
        lastname: "V",
      },
    ] as never);
    mockPrisma.notification_queue.create.mockResolvedValue({
      id: "row-1",
    } as never);

    await post({});

    const where = mockPrisma.user.findMany.mock.calls[0][0]?.where as {
      organizationId: string;
      isActive: boolean;
      OR: unknown[];
    };
    expect(where.organizationId).toBe(ORG);
    expect(where.isActive).toBe(true);
    expect(where.OR).toContainEqual({
      roles: {
        some: { role: { permissions: { has: "reservation:approve" } } },
      },
    });
    const recipients = mockPrisma.notification_queue.create.mock.calls.map(
      (call) => call[0].data.userId,
    );
    expect(recipients).toEqual(["approver-1"]);
  });
});

describe("PUT /api/requests: decision notification", () => {
  it("sends the requester one entry, not an extra assignment mail", async () => {
    vi.mocked(requireApiAuth).mockResolvedValue(admin as never);
    mockPrisma.itemRequest.findUnique.mockResolvedValue(
      stored("pending") as never,
    );
    mockPrisma.user.findUnique.mockResolvedValue({
      userid: "aaaaaaaa-aaaa-4aaa-8aaa-000000000001",
      email: "u@x",
    } as never);
    mockPrisma.notification_queue.create.mockResolvedValue({
      id: "row-1",
    } as never);

    await put({ status: "approved" });

    const types = mockPrisma.notification_queue.create.mock.calls.map(
      (call) => call[0].data.type,
    );
    expect(types).toEqual(["request_decision"]);
  });
});

describe("return notifications", () => {
  const queued = () =>
    mockPrisma.notification_queue.create.mock.calls.map((call) => ({
      subject: call[0].data.subject,
      body: call[0].data.body,
    }));

  beforeEach(() => {
    mockPrisma.notification_queue.create.mockResolvedValue({
      id: "row-1",
    } as never);
    mockPrisma.user.findUnique.mockResolvedValue({
      userid: "aaaaaaaa-aaaa-4aaa-8aaa-000000000001",
      email: "u@x",
    } as never);
  });

  it("tells approvers that a return is waiting", async () => {
    mockPrisma.user.findMany.mockResolvedValue([
      { userid: "approver-1", email: "a@x", firstname: "A", lastname: "B" },
    ] as never);
    mockPrisma.userAssets.findFirst.mockResolvedValue({
      userassetsid: "ua-1",
    } as never);
    mockPrisma.itemRequest.findFirst.mockResolvedValue(
      stored("approved") as never,
    );

    await post({ status: "return_pending" });

    expect(queued()).toEqual([
      {
        subject: "New return request",
        body: expect.stringMatching(/wants to return .+ Confirm/),
      },
    ]);
  });

  it.each([new Date(), null])(
    "calls a cancelled return what it is (approved: %s)",
    async (approvedAt) => {
      mockPrisma.itemRequest.findUnique.mockResolvedValue(
        stored("return_pending", { approvedAt }) as never,
      );

      await put({ status: "cancelled" });

      expect(queued()).toEqual([
        {
          subject: "Return request cancelled",
          body: expect.stringContaining("has been cancelled"),
        },
      ]);
    },
  );
});

describe("PUT /api/requests: recipient", () => {
  it.each(["accessory", "consumable", "licence"])(
    "does not hand a %s to a deactivated user",
    async (entityType) => {
      vi.mocked(requireApiAuth).mockResolvedValue(admin as never);
      mockPrisma.itemRequest.findUnique.mockResolvedValue(
        stored("pending", { entityType }) as never,
      );
      mockPrisma.user.findFirst.mockResolvedValue({ isActive: false } as never);

      const res = await put({ status: "approved" });
      const { body } = await parseResponse<{ error: string }>(res);

      expect(res.status).toBe(409);
      expect(body.error).toBe("Target user is deactivated");
      expect(mockPrisma.userAccessoires.create).not.toHaveBeenCalled();
      expect(mockPrisma.consumable.updateMany).not.toHaveBeenCalled();
      expect(mockPrisma.licence.update).not.toHaveBeenCalled();
    },
  );
});

describe("requests end when the item goes back", () => {
  const closesHeld = (entityType: string, entityId: string) =>
    expect(mockPrisma.itemRequest.updateMany).toHaveBeenCalledWith({
      where: {
        entityType,
        entityId,
        userId: "aaaaaaaa-aaaa-4aaa-8aaa-000000000001",
        status: { in: ["approved", "return_pending"] },
      },
      data: expect.objectContaining({ status: "returned" }),
    });

  it("frees the licence seat when a return is confirmed", async () => {
    vi.mocked(requireApiAuth).mockResolvedValue(admin as never);
    mockPrisma.itemRequest.findUnique.mockResolvedValue(
      stored("return_pending", {
        entityType: "licence",
        entityId: "cccccccc-cccc-4ccc-8ccc-000000000007",
      }) as never,
    );

    expect((await put({ status: "returned" })).status).toBe(200);

    expect(mockPrisma.licenceSeatAssignment.updateMany).toHaveBeenCalledWith({
      where: {
        licenceId: "cccccccc-cccc-4ccc-8ccc-000000000007",
        userId: "aaaaaaaa-aaaa-4aaa-8aaa-000000000001",
        unassignedAt: null,
      },
      data: { unassignedAt: expect.any(Date) },
    });
    expect(mockPrisma.licence.updateMany).toHaveBeenCalledWith({
      where: {
        licenceid: "cccccccc-cccc-4ccc-8ccc-000000000007",
        licenceduserid: "aaaaaaaa-aaaa-4aaa-8aaa-000000000001",
      },
      data: { licenceduserid: null },
    });
  });

  it("closes the request when a licence is unassigned", async () => {
    vi.mocked(requirePermission).mockResolvedValue(admin as never);
    mockPrisma.licence.findFirst
      .mockResolvedValueOnce({
        licenceid: "cccccccc-cccc-4ccc-8ccc-000000000007",
        licenceduserid: "aaaaaaaa-aaaa-4aaa-8aaa-000000000001",
      } as never)
      .mockResolvedValue(null);
    mockPrisma.licenceSeatAssignment.findFirst.mockResolvedValue(null);
    mockPrisma.licence.update.mockResolvedValue({} as never);

    const res = await unassignLicence(
      createMockRequest("/api/licence/unassign", {
        method: "DELETE",
        body: { licenceId: "cccccccc-cccc-4ccc-8ccc-000000000007" },
      }) as NextRequest,
    );

    expect(res.status).toBe(200);
    closesHeld("licence", "cccccccc-cccc-4ccc-8ccc-000000000007");
  });

  it("releases the seat of the person named in the unassign call", async () => {
    vi.mocked(requirePermission).mockResolvedValue(admin as never);
    mockPrisma.licence.findFirst.mockResolvedValue({
      licenceid: "cccccccc-cccc-4ccc-8ccc-000000000007",
      licenceduserid: null,
    } as never);
    mockPrisma.licence.update.mockResolvedValue({} as never);

    const res = await unassignLicence(
      createMockRequest("/api/licence/unassign", {
        method: "DELETE",
        body: {
          licenceId: "cccccccc-cccc-4ccc-8ccc-000000000007",
          userId: "aaaaaaaa-aaaa-4aaa-8aaa-000000000001",
        },
      }) as NextRequest,
    );

    expect(res.status).toBe(200);
    expect(mockPrisma.licenceSeatAssignment.updateMany).toHaveBeenCalled();
    closesHeld("licence", "cccccccc-cccc-4ccc-8ccc-000000000007");
  });

  it("closes the request when an accessory is unassigned", async () => {
    vi.mocked(requireApiAdmin).mockResolvedValue(admin as never);
    mockPrisma.accessories.findFirst.mockResolvedValue({
      accessorieid: "cccccccc-cccc-4ccc-8ccc-000000000005",
    } as never);
    mockPrisma.userAccessoires.deleteMany.mockResolvedValue({ count: 1 });

    const res = await unassignAccessory(
      createMockRequest("/api/userAccessoires/unassign", {
        method: "DELETE",
        body: {
          userId: "aaaaaaaa-aaaa-4aaa-8aaa-000000000001",
          accessorieId: "cccccccc-cccc-4ccc-8ccc-000000000005",
        },
      }) as NextRequest,
    );

    expect(res.status).toBe(200);
    closesHeld("accessory", "cccccccc-cccc-4ccc-8ccc-000000000005");
  });

  it("closes the request when a licence seat is released", async () => {
    vi.mocked(requirePermission).mockResolvedValue(admin as never);
    mockPrisma.licenceSeatAssignment.findUnique.mockResolvedValue({
      licenceId: "cccccccc-cccc-4ccc-8ccc-000000000007",
      userId: "aaaaaaaa-aaaa-4aaa-8aaa-000000000001",
      seatNumber: 1,
      unassignedAt: null,
      user: {},
      licence: { organizationId: ORG, licencekey: null },
    } as never);
    mockPrisma.licenceSeatAssignment.update.mockResolvedValue({} as never);
    mockPrisma.licenceSeatAssignment.findFirst.mockResolvedValue(null);
    mockPrisma.licence.findFirst.mockResolvedValue(null);

    const res = await releaseSeat(
      new Request(
        "http://localhost/api/licence/seats/cccccccc-cccc-4ccc-8ccc-000000000009",
        {
          method: "DELETE",
        },
      ),
      {
        params: Promise.resolve({ id: "cccccccc-cccc-4ccc-8ccc-000000000009" }),
      },
    );

    expect(res.status).toBe(200);
    closesHeld("licence", "cccccccc-cccc-4ccc-8ccc-000000000007");
  });

  it("closes the request when the licence form removes the holder", async () => {
    vi.mocked(requirePermission).mockResolvedValue(admin as never);
    givenLicence({
      licenceid: "cccccccc-cccc-4ccc-8ccc-000000000007",
      licenceduserid: "aaaaaaaa-aaaa-4aaa-8aaa-000000000001",
      seatCount: 1,
    });
    mockPrisma.licence.update.mockResolvedValue({
      licenceid: "cccccccc-cccc-4ccc-8ccc-000000000007",
      licencekey: null,
      licenceduserid: null,
    } as never);
    mockPrisma.itemRequest.findMany.mockResolvedValue([
      { userId: "aaaaaaaa-aaaa-4aaa-8aaa-000000000001" },
    ] as never);

    const res = await updateLicence(
      createMockRequest("/api/licence", {
        method: "PUT",
        body: {
          licenceid: "0b9f4c1e-6c1a-4f55-9d1c-2f3a4b5c6d7e",
          licenceduserid: null,
        },
      }) as NextRequest,
    );

    expect(res.status).toBe(200);
    closesHeld("licence", "cccccccc-cccc-4ccc-8ccc-000000000007");
  });

  describe("naming a person on a licence", () => {
    const LICENCE = "cccccccc-cccc-4ccc-8ccc-000000000007";
    const FORMER = "aaaaaaaa-aaaa-4aaa-8aaa-000000000001";
    const NEXT = "aaaaaaaa-aaaa-4aaa-8aaa-000000000002";
    const assign = () =>
      assignLicence(
        createMockRequest("/api/licence/assign", {
          method: "POST",
          body: { licenceId: LICENCE, userId: NEXT },
        }) as NextRequest,
      );

    beforeEach(() => {
      vi.mocked(requirePermission).mockResolvedValue(admin as never);
      mockPrisma.user.findFirst.mockResolvedValue({ isActive: true } as never);
      mockPrisma.licence.update.mockResolvedValue({
        licenceid: LICENCE,
        licencekey: null,
      } as never);
      mockPrisma.itemRequest.findMany.mockResolvedValue([
        { userId: FORMER },
      ] as never);
    });

    it("ends the request of the person it replaces", async () => {
      givenLicence({
        licenceid: LICENCE,
        licenceduserid: FORMER,
        seatCount: 1,
      });
      mockPrisma.licenceSeatAssignment.findMany.mockResolvedValue([]);

      expect((await assign()).status).toBe(200);
      closesHeld("licence", LICENCE);
    });

    it("answers 409 when every seat is taken by someone else", async () => {
      givenLicence({ licenceid: LICENCE, licenceduserid: null, seatCount: 1 });
      mockPrisma.licenceSeatAssignment.findMany.mockResolvedValue([
        { userId: "someone-else" },
      ] as never);

      expect((await assign()).status).toBe(409);
      expect(mockPrisma.licence.update).not.toHaveBeenCalled();
    });
  });

  it("closes the old holder's request when an assignment moves", async () => {
    vi.mocked(requireApiAdmin).mockResolvedValue(admin as never);
    mockPrisma.userAssets.findFirst
      .mockResolvedValueOnce({
        userassetsid: "ua-1",
        assetid: "cccccccc-cccc-4ccc-8ccc-000000000004",
      } as never)
      .mockResolvedValue(null);
    mockPrisma.user.findFirst.mockResolvedValue({
      userid: "aaaaaaaa-aaaa-4aaa-8aaa-000000000002",
      isActive: true,
    } as never);
    mockPrisma.itemRequest.findMany.mockResolvedValue([
      { userId: "aaaaaaaa-aaaa-4aaa-8aaa-000000000001" },
    ] as never);

    const res = await reassignAsset(
      createMockRequest("/api/userAssets/update", {
        method: "PUT",
        body: {
          userAssetsId: "ua-1",
          userId: "aaaaaaaa-aaaa-4aaa-8aaa-000000000002",
        },
      }) as NextRequest,
    );

    expect(res.status).toBe(200);
    closesHeld("asset", "cccccccc-cccc-4ccc-8ccc-000000000004");
  });

  it("does not let an old approval block a new request", async () => {
    mockPrisma.itemRequest.findMany.mockResolvedValue([
      { userId: "aaaaaaaa-aaaa-4aaa-8aaa-000000000001" },
    ] as never);

    const res = await post({});

    expect(res.status).toBe(201);
    closesHeld("asset", "cccccccc-cccc-4ccc-8ccc-000000000004");
  });

  it("lets a consumable that was handed out be requested again", async () => {
    mockPrisma.consumable.findFirst.mockResolvedValue({
      quantity: 5,
    } as never);

    const res = await post({
      entityType: "consumable",
      entityId: "cccccccc-cccc-4ccc-8ccc-000000000006",
    });

    expect(res.status).toBe(201);
    expect(mockPrisma.itemRequest.findFirst).toHaveBeenCalledWith({
      where: expect.objectContaining({
        status: {
          notIn: ["returned", "rejected", "cancelled", "approved"],
        },
      }),
    });
  });
});

describe("deleting an item ends its requests", () => {
  const remove = (url: string, body: Record<string, unknown>) =>
    createMockRequest(url, { method: "DELETE", body }) as NextRequest;
  const ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

  beforeEach(() => {
    vi.mocked(requirePermission).mockResolvedValue(admin as never);
    mockPrisma.accessories.findFirst.mockResolvedValue({
      accessorieid: ID,
    } as never);
    mockPrisma.consumable.findFirst.mockResolvedValue({
      consumableid: ID,
    } as never);
    mockPrisma.licence.findFirst.mockResolvedValue({ licenceid: ID } as never);
  });

  it.each([
    [
      "accessory",
      () =>
        deleteAccessory(
          remove("/api/accessories/deleteAccessory", { accessoryId: ID }),
        ),
    ],
    [
      "consumable",
      () => deleteConsumable(remove("/api/consumable", { consumableid: ID })),
    ],
    ["licence", () => deleteLicence(remove("/api/licence", { licenceid: ID }))],
  ])("%s", async (entityType, run) => {
    expect((await run()).status).toBe(200);
    expect(mockPrisma.itemRequest.deleteMany).toHaveBeenCalledWith({
      where: { entityType, entityId: ID },
    });
    expect(mockPrisma.$transaction).toHaveBeenCalled();
  });
});

describe("the right to request items", () => {
  const barred = { ...member, canRequest: false };

  it("refuses a new request without it", async () => {
    vi.mocked(requireApiAuth).mockResolvedValue(barred as never);
    const res = await post({});
    const { body } = await parseResponse<{ error: string }>(res);
    expect(res.status).toBe(403);
    expect(body.error).toBe(
      "You do not have permission to request items. Ask an administrator.",
    );
    expect(mockPrisma.itemRequest.create).not.toHaveBeenCalled();
  });

  it("never stops a return", async () => {
    vi.mocked(requireApiAuth).mockResolvedValue(barred as never);
    mockPrisma.userAssets.findFirst.mockResolvedValue({
      userassetsid: "ua-1",
    } as never);
    mockPrisma.itemRequest.findFirst.mockResolvedValue(
      stored("approved") as never,
    );
    expect((await post({ status: "return_pending" })).status).toBe(200);
  });

  it("does not apply to administrators", async () => {
    vi.mocked(requireApiAuth).mockResolvedValue({
      ...admin,
      canRequest: false,
    } as never);
    expect((await post({})).status).toBe(201);
  });
});

describe("nobody but an administrator decides their own request", () => {
  const own = { userId: "manager-1" };

  it.each([
    ["approved", "pending"],
    ["rejected", "pending"],
    ["returned", "return_pending"],
  ])("refuses an approver to set %s", async (to, from) => {
    vi.mocked(requireApiAuth).mockResolvedValue(assetManager as never);
    mockPrisma.itemRequest.findUnique.mockResolvedValue(
      stored(from, own) as never,
    );

    const res = await put({ status: to });
    const { body } = await parseResponse<{ error: string }>(res);

    expect(res.status).toBe(403);
    expect(body.error).toBe(
      "You cannot decide your own request. Ask another approver.",
    );
    expect(mockPrisma.itemRequest.updateMany).not.toHaveBeenCalled();
  });

  it("lets an approver cancel their own request", async () => {
    vi.mocked(requireApiAuth).mockResolvedValue(assetManager as never);
    mockPrisma.itemRequest.findUnique.mockResolvedValue(
      stored("pending", own) as never,
    );
    expect((await put({ status: "cancelled" })).status).toBe(200);
  });

  it("lets an administrator decide their own", async () => {
    vi.mocked(requireApiAuth).mockResolvedValue(admin as never);
    mockPrisma.itemRequest.findUnique.mockResolvedValue(
      stored("pending", { userId: admin.id }) as never,
    );
    expect((await put({ status: "rejected" })).status).toBe(200);
  });
});

describe("request notification text", () => {
  it("shows the item and requester names as text", async () => {
    vi.mocked(requireApiAuth).mockResolvedValue({
      ...member,
      name: "<b>Ann</b>",
    } as never);
    mockPrisma.user.findMany.mockResolvedValue([
      { userid: "approver-1", email: "a@x", firstname: "A", lastname: "B" },
    ] as never);
    mockPrisma.notification_queue.create.mockResolvedValue({
      id: "row-1",
    } as never);
    mockPrisma.asset.findUnique.mockResolvedValue({
      assetname: "<i>Laptop</i>",
    } as never);

    await post({});

    const body =
      mockPrisma.notification_queue.create.mock.calls[0][0].data.body;
    expect(body).toContain("&lt;b&gt;Ann&lt;/b&gt;");
    expect(body).toContain("&lt;i&gt;Laptop&lt;/i&gt;");
  });
});
