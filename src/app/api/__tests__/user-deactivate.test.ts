import { describe, it, expect, vi, beforeEach } from "vitest";
import { createMockRequest } from "../../../../tests/setup/test-helpers";

vi.mock("@/lib/prisma");
vi.mock("@/lib/api-auth");
vi.mock("@/lib/logger");
vi.mock("@/lib/rbac", () => ({ hasPermission: vi.fn() }));
vi.mock("@/lib/auth-utils", () => ({ setUserPassword: vi.fn() }));
vi.mock("@/lib/webhooks", () => ({
  triggerWebhook: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/cache", () => ({
  invalidateCacheByPrefix: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/deployment-mode", () => ({ isCloudMode: () => true }));
vi.mock("@/lib/entitlements", () => ({
  getEffectiveEntitlements: vi.fn(),
}));
vi.mock("@/lib/audit-log", () => ({
  createAuditLog: vi.fn().mockResolvedValue(undefined),
  AUDIT_ACTIONS: { UPDATE: "UPDATE" },
  AUDIT_ENTITIES: { USER: "user" },
}));
vi.mock("@/lib/organization-context", () => ({
  getOrganizationContext: vi.fn().mockResolvedValue(null),
  scopeToOrganization: vi.fn(
    (where: Record<string, unknown>, organizationId?: string | null) => ({
      ...where,
      organizationId: organizationId ?? null,
    }),
  ),
}));

import { PUT } from "@/app/api/user/route";
import prisma from "@/lib/prisma";
import { requireApiAuth, requireWritableOrg } from "@/lib/api-auth";
import { Prisma } from "@prisma/client";
import { createAuditLog } from "@/lib/audit-log";
import { getEffectiveEntitlements } from "@/lib/entitlements";

const mockPrisma = vi.mocked(prisma, true);

const ORG = "org-uuid-001";
const ADMIN_ID = "aaaaaaaa-0000-4000-8000-000000000001";
const TARGET_ID = "aaaaaaaa-0000-4000-8000-000000000002";

const admin = {
  id: ADMIN_ID,
  isAdmin: true,
  organizationId: ORG,
  orgStatus: "active" as const,
};
const member = {
  id: "aaaaaaaa-0000-4000-8000-000000000003",
  isAdmin: false,
  organizationId: ORG,
  orgStatus: "active" as const,
};

const put = (body: Record<string, unknown>) =>
  PUT(createMockRequest("/api/user", { method: "PUT", body }));

const setTarget = (row: Record<string, unknown>) =>
  mockPrisma.user.findFirst.mockResolvedValue({
    change_date: new Date("2026-10-01T10:00:00.000Z"),
    email: "target@example.com",
    username: "target@example.com",
    isActive: true,
    accessExpiresAt: null,
    ...row,
  } as never);

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireApiAuth).mockResolvedValue(admin as never);
  vi.mocked(requireWritableOrg).mockResolvedValue(undefined);
  vi.mocked(getEffectiveEntitlements).mockResolvedValue({
    features: [],
    maxAssets: null,
    maxUsers: 3,
  });
  setTarget({});
  // Another active admin remains unless a test says otherwise.
  mockPrisma.user.count.mockResolvedValue(1);
  mockPrisma.user.update.mockResolvedValue({
    userid: TARGET_ID,
    organizationId: ORG,
  } as never);
  mockPrisma.sessions.deleteMany.mockResolvedValue({ count: 2 });
});

describe("PUT /api/user with isActive", () => {
  it("refuses to deactivate yourself", async () => {
    const res = await put({ userid: ADMIN_ID, isActive: false });

    expect(res.status).toBe(400);
    expect(mockPrisma.user.update).not.toHaveBeenCalled();
    expect(mockPrisma.sessions.deleteMany).not.toHaveBeenCalled();
  });

  it("refuses to deactivate when no other active admin would remain", async () => {
    mockPrisma.user.count.mockResolvedValue(0);

    const res = await put({ userid: TARGET_ID, isActive: false });

    expect(res.status).toBe(400);
    expect(mockPrisma.user.update).not.toHaveBeenCalled();
    expect(mockPrisma.sessions.deleteMany).not.toHaveBeenCalled();
  });

  it("deactivates, deletes the user's sessions and audits the changed key", async () => {
    const res = await put({ userid: TARGET_ID, isActive: false });

    expect(res.status).toBe(200);
    expect(mockPrisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userid: TARGET_ID, organizationId: "org-uuid-001" },
        data: expect.objectContaining({ isActive: false }),
      }),
    );
    expect(mockPrisma.sessions.deleteMany).toHaveBeenCalledWith({
      where: { userId: TARGET_ID },
    });
    expect(createAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        details: { changedKeys: ["isActive"] },
      }),
    );
  });

  it("treats a repeated deactivation as no change and keeps sessions alone", async () => {
    setTarget({ isActive: false });

    const res = await put({ userid: TARGET_ID, isActive: false });

    expect(res.status).toBe(200);
    expect(mockPrisma.sessions.deleteMany).not.toHaveBeenCalled();
    expect(mockPrisma.user.count).not.toHaveBeenCalled();
  });

  it("refuses reactivation when the plan's user limit is reached", async () => {
    setTarget({ isActive: false });
    mockPrisma.user.count.mockResolvedValue(3);

    const res = await put({ userid: TARGET_ID, isActive: true });

    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({
      error: "Forbidden: Your organization has reached its user limit",
      code: "limit_reached",
      resource: "users",
      max: 3,
    });
    expect(mockPrisma.user.update).not.toHaveBeenCalled();
  });

  it("allows reactivation while the active count is below the limit", async () => {
    setTarget({ isActive: false });
    mockPrisma.user.count.mockResolvedValue(2);

    const res = await put({ userid: TARGET_ID, isActive: true });

    expect(res.status).toBe(200);
  });

  it("clears an access expiry that has passed on reactivation", async () => {
    setTarget({
      isActive: false,
      accessExpiresAt: new Date("2026-01-01T00:00:00.000Z"),
    });

    const res = await put({ userid: TARGET_ID, isActive: true });

    expect(res.status).toBe(200);
    expect(mockPrisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          isActive: true,
          accessExpiresAt: null,
        }),
      }),
    );
  });

  it("refuses to reactivate an anonymized user with 409", async () => {
    setTarget({
      isActive: false,
      email: "deleted-1234@anonymized.local",
    });

    const res = await put({ userid: TARGET_ID, isActive: true });

    expect(res.status).toBe(409);
    expect(mockPrisma.user.update).not.toHaveBeenCalled();
    expect(mockPrisma.$transaction).not.toHaveBeenCalled();
  });

  it("keeps a future access expiry on reactivation", async () => {
    const future = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    setTarget({ isActive: false, accessExpiresAt: future });

    await put({ userid: TARGET_ID, isActive: true });

    const data = mockPrisma.user.update.mock.calls[0][0].data as Record<
      string,
      unknown
    >;
    expect(data).not.toHaveProperty("accessExpiresAt");
  });

  it("skips the limit check when the user is already active", async () => {
    const res = await put({ userid: TARGET_ID, isActive: true });

    expect(res.status).toBe(200);
    expect(getEffectiveEntitlements).not.toHaveBeenCalled();
  });

  it("rejects isActive from a non-admin with 400", async () => {
    vi.mocked(requireApiAuth).mockResolvedValue(member as never);

    const res = await put({ userid: member.id, isActive: false });

    expect(res.status).toBe(400);
    expect(mockPrisma.user.update).not.toHaveBeenCalled();
  });

  it("counts seats on the transaction client, in a Serializable transaction", async () => {
    setTarget({ isActive: false });
    mockPrisma.user.count.mockResolvedValue(2);
    const tx = new Proxy(prisma, {});
    mockPrisma.$transaction.mockImplementationOnce((async (
      fn: (client: unknown) => Promise<unknown>,
      options: unknown,
    ) => {
      txOptions = options;
      return fn(tx);
    }) as never);
    let txOptions: unknown;
    const countSpy = vi.spyOn(mockPrisma.user, "count");

    const res = await put({ userid: TARGET_ID, isActive: true });

    expect(res.status).toBe(200);
    expect(txOptions).toEqual({
      isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
    });
    expect(countSpy).toHaveBeenCalledWith({
      where: {
        organizationId: ORG,
        isActive: true,
        userid: { not: TARGET_ID },
      },
    });
  });

  it("answers 409 when two reactivations collide (serialization failure)", async () => {
    setTarget({ isActive: false });
    mockPrisma.$transaction.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError("conflict", {
        code: "P2034",
        clientVersion: "test",
      }),
    );

    const res = await put({ userid: TARGET_ID, isActive: true });

    expect(res.status).toBe(409);
    expect(mockPrisma.user.update).not.toHaveBeenCalled();
  });
});
