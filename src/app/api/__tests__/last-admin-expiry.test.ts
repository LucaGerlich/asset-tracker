import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  createMockRequest,
  parseResponse,
} from "../../../../tests/setup/test-helpers";

vi.mock("@/lib/prisma");
vi.mock("@/lib/api-auth");
vi.mock("@/lib/logger");
vi.mock("@/lib/email", () => ({ queueEmail: vi.fn() }));
vi.mock("@/lib/audit-log", () => ({
  createAuditLog: vi.fn().mockResolvedValue(undefined),
  AUDIT_ACTIONS: { UPDATE: "UPDATE" },
  AUDIT_ENTITIES: { USER: "user" },
}));
vi.mock("@/lib/webhooks", () => ({
  triggerWebhook: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/cache", () => ({
  invalidateCacheByPrefix: vi.fn().mockResolvedValue(undefined),
}));

import { Prisma } from "@prisma/client";
import { PUT } from "@/app/api/user/route";
import { processAccessExpiry } from "@/lib/access-expiry";
import { requireApiAuth } from "@/lib/api-auth";
import { LAST_ADMIN_MESSAGE } from "@/lib/admin-demotion";
import { logger } from "@/lib/logger";
import prisma from "@/lib/prisma";
import { queueEmail } from "@/lib/email";

const mockPrisma = vi.mocked(prisma, true);
const ADMIN = "22222222-2222-4222-8222-222222222222";
const OTHER = "11111111-1111-4111-8111-111111111111";
const LATER = "2030-01-01T12:00:00.000Z";

const put = async (body: Record<string, unknown>) =>
  parseResponse<{ error?: string }>(
    await PUT(
      createMockRequest("http://localhost/api/user", { method: "PUT", body }),
    ),
  );

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireApiAuth).mockResolvedValue({
    id: ADMIN,
    isAdmin: true,
    organizationId: "org-1",
    orgStatus: "active",
  });
  mockPrisma.user.findFirst.mockResolvedValue({
    change_date: null,
    email: "o@example.com",
    username: "other",
    isActive: true,
    accessExpiresAt: null,
  } as never);
  mockPrisma.user.update.mockResolvedValue({ userid: OTHER } as never);
  mockPrisma.user.findMany.mockResolvedValue([]);
  mockPrisma.user.count.mockResolvedValue(0);
});

describe("an access expiry on an administrator", () => {
  it("is refused on one's own account", async () => {
    const { status, body } = await put({
      userid: ADMIN,
      accessExpiresAt: LATER,
    });
    expect(status).toBe(400);
    expect(body.error).toBe(
      "You cannot set an expiry date on your own account.",
    );
    expect(mockPrisma.user.update).not.toHaveBeenCalled();
  });

  it("is refused when no administrator without an expiry would remain", async () => {
    const { status, body } = await put({
      userid: OTHER,
      accessExpiresAt: LATER,
    });
    expect(status).toBe(400);
    expect(body.error).toBe(LAST_ADMIN_MESSAGE);
    expect(mockPrisma.user.count.mock.calls[0][0]?.where).toMatchObject({
      isadmin: true,
      isActive: true,
      accessExpiresAt: null,
    });
    expect(mockPrisma.user.update).not.toHaveBeenCalled();
  });

  it("is written while another administrator remains", async () => {
    mockPrisma.user.count.mockResolvedValue(1);
    expect((await put({ userid: OTHER, accessExpiresAt: LATER })).status).toBe(
      200,
    );
  });
});

describe("the expiry job", () => {
  const expired = {
    userid: OTHER,
    firstname: "Only",
    lastname: "Admin",
    email: "only@example.com",
    isadmin: true,
    organizationId: "org-1",
    accessExpiresAt: new Date(Date.now() - 1000),
  };
  /**
   * Only this row, with the expiry date that was read, is written. The range
   * of a millisecond covers the microseconds the database keeps.
   */
  const asRead = {
    userid: OTHER,
    isActive: true,
    accessExpiresAt: {
      gt: new Date(expired.accessExpiresAt.getTime() - 1),
      lt: new Date(expired.accessExpiresAt.getTime() + 1),
    },
  };

  beforeEach(() => {
    mockPrisma.user.findMany.mockResolvedValueOnce([expired] as never);
    mockPrisma.user.updateMany.mockResolvedValue({ count: 1 });
  });

  it("ends the access of an administrator while another can sign in", async () => {
    mockPrisma.user.count.mockResolvedValue(1);

    const result = await processAccessExpiry();

    expect(result.expired).toBe(1);
    expect(mockPrisma.user.count.mock.calls[0][0]?.where).toEqual({
      organizationId: "org-1",
      userid: { not: OTHER },
      isadmin: true,
      isActive: true,
      OR: [
        { accessExpiresAt: null },
        { accessExpiresAt: { gt: expect.any(Date) } },
      ],
    });
    expect(mockPrisma.user.updateMany).toHaveBeenCalledWith({
      where: asRead,
      data: { isActive: false },
    });
  });

  it("keeps the only administrator, says so and logs it", async () => {
    const result = await processAccessExpiry();

    expect(result.expired).toBe(0);
    expect(mockPrisma.user.updateMany).toHaveBeenCalledWith({
      where: asRead,
      data: { accessExpiresAt: null },
    });
    expect(mockPrisma.audit_logs.create.mock.calls[0][0].data).toMatchObject({
      entity: "user",
      entityId: OTHER,
      details: JSON.stringify({ reason: "last_admin_expiry_removed" }),
    });
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining("only administrator"),
      expect.objectContaining({ userId: OTHER }),
    );
    const [userId, , recipient, , body] = vi.mocked(queueEmail).mock.calls[0];
    expect([userId, recipient]).toEqual([OTHER, "only@example.com"]);
    expect(body).toContain("no other administrator");
  });

  it("checks and writes in one serializable transaction", async () => {
    await processAccessExpiry();

    expect(mockPrisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: "Serializable",
    });
  });

  it.each([true, false])(
    "leaves access that was extended in the meantime (administrator: %s)",
    async (isadmin) => {
      mockPrisma.user.findMany.mockReset().mockResolvedValue([]);
      mockPrisma.user.findMany.mockResolvedValueOnce([
        { ...expired, isadmin },
      ] as never);
      mockPrisma.user.updateMany.mockResolvedValue({ count: 0 });

      const result = await processAccessExpiry();

      expect(result.expired).toBe(0);
      expect(mockPrisma.audit_logs.create).not.toHaveBeenCalled();
      expect(queueEmail).not.toHaveBeenCalled();
    },
  );

  it("leaves a serialization conflict to the next run", async () => {
    mockPrisma.$transaction.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError("conflict", {
        code: "P2034",
        clientVersion: "7",
      }),
    );

    await expect(processAccessExpiry()).resolves.toMatchObject({ expired: 0 });
    expect(queueEmail).not.toHaveBeenCalled();
  });
});

describe("a password set for someone else", () => {
  it("ends that person's sessions", async () => {
    expect(
      (await put({ userid: OTHER, password: "A-long-password-1!" })).status,
    ).toBe(200);
    expect(mockPrisma.sessions.deleteMany).toHaveBeenCalledWith({
      where: { userId: OTHER },
    });
  });

  it("leaves sessions alone when no password is sent", async () => {
    await put({ userid: OTHER, lan: "x" });
    expect(mockPrisma.sessions.deleteMany).not.toHaveBeenCalled();
  });
});
