import { describe, it, expect, vi, beforeEach } from "vitest";
import { parseResponse } from "../../../../tests/setup/test-helpers";

vi.mock("@/lib/prisma");
vi.mock("@/lib/api-auth");
vi.mock("@/lib/logger");
vi.mock("@/lib/audit-log", () => ({
  createAuditLog: vi.fn().mockResolvedValue(undefined),
  AUDIT_ACTIONS: { DELETE: "DELETE" },
}));
vi.mock("@/lib/organization-context", () => ({
  getOrganizationContext: vi.fn(),
}));
vi.mock("@/lib/account-lockout", () => ({
  recordSuccessfulLogin: vi.fn().mockResolvedValue(undefined),
}));

import { POST } from "@/app/api/admin/gdpr/anonymize/[userId]/route";
import prisma from "@/lib/prisma";
import { requireApiAdmin } from "@/lib/api-auth";
import { getOrganizationContext } from "@/lib/organization-context";
import { recordSuccessfulLogin } from "@/lib/account-lockout";

const mockPrisma = vi.mocked(prisma, true);

const ADMIN_ID = "admin-uuid-001";
const ADMIN_ORG = "org-uuid-001";
const TARGET_ID = "target-uuid-1";

function target(overrides: Record<string, unknown> = {}) {
  return {
    userid: TARGET_ID,
    firstname: "Tina",
    lastname: "Target",
    email: "Tina@Example.com",
    username: "tina",
    isadmin: false,
    organizationId: ADMIN_ORG,
    ...overrides,
  };
}

function anonymize(userId = TARGET_ID, body?: Record<string, unknown>) {
  return POST(
    new Request("http://localhost/api/admin/gdpr/anonymize/x", {
      method: "POST",
      ...(body ? { body: JSON.stringify(body) } : {}),
    }),
    { params: Promise.resolve({ userId }) },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireApiAdmin).mockResolvedValue({
    id: ADMIN_ID,
    isAdmin: true,
    organizationId: ADMIN_ORG,
    orgStatus: "active",
  });
  vi.mocked(getOrganizationContext).mockResolvedValue({
    organization: { id: ADMIN_ORG },
  } as never);
  mockPrisma.user.findUnique.mockResolvedValue(target() as never);
  mockPrisma.audit_logs.findMany.mockResolvedValue([] as never);
  mockPrisma.itemRequest.findMany.mockResolvedValue([] as never);
  mockPrisma.tickets.findMany.mockResolvedValue([] as never);
  mockPrisma.user.findMany.mockResolvedValue([] as never);
});

describe("POST /api/admin/gdpr/anonymize/[userId]", () => {
  it("ends the account: deactivates, clears credentials and removes sign-in material", async () => {
    const { status } = await parseResponse(await anonymize());

    expect(status).toBe(200);
    expect(mockPrisma.user.update).toHaveBeenCalledWith({
      where: { userid: TARGET_ID },
      data: expect.objectContaining({
        firstname: "[Deleted]",
        lastname: "User",
        username: null,
        isActive: false,
        password: null,
        twoFactorEnabled: false,
        externalId: null,
        ldapDN: null,
        scimProviderId: null,
      }),
    });
    const where = { where: { userId: TARGET_ID } };
    expect(mockPrisma.sessions.deleteMany).toHaveBeenCalledWith(where);
    expect(mockPrisma.accounts.deleteMany).toHaveBeenCalledWith(where);
    expect(mockPrisma.userRole.deleteMany).toHaveBeenCalledWith(where);
    expect(mockPrisma.twoFactor.deleteMany).toHaveBeenCalledWith(where);
    expect(mockPrisma.apiKey.updateMany).toHaveBeenCalledWith({
      where: { userId: TARGET_ID },
      data: { isActive: false },
    });
  });

  it("redacts names and free-text notes in the audit entries it keeps", async () => {
    mockPrisma.audit_logs.findMany.mockResolvedValue([
      {
        id: "log-1",
        details: JSON.stringify({ comment: "Tina broke it", name: "Tina" }),
      },
    ] as never);

    await anonymize();

    expect(JSON.stringify(mockPrisma.audit_logs.update.mock.calls)).not.toMatch(
      /Tina/,
    );
  });

  it("redacts the sign-in name a directory sent", async () => {
    mockPrisma.audit_logs.findMany.mockResolvedValue([
      {
        id: "log-1",
        details: JSON.stringify({
          userName: "upn.tina@corp.example",
          nameID: "tina@idp.example",
        }),
      },
    ] as never);

    await anonymize();

    expect(
      JSON.stringify(mockPrisma.audit_logs.update.mock.calls),
    ).not.toContain("tina");
  });

  it("removes pending set-password and reset links, however the address is spelled", async () => {
    await anonymize();

    expect(mockPrisma.verification.deleteMany).toHaveBeenCalledWith({
      where: {
        identifier: {
          in: [
            `set-password:${TARGET_ID}`,
            "Tina@Example.com",
            "tina@example.com",
          ],
        },
      },
    });
  });

  it("clears lockout rows for the old address in every spelling and the old username", async () => {
    await anonymize();

    const keys = vi
      .mocked(recordSuccessfulLogin)
      .mock.calls.map(([key]) => key);
    expect(keys).toEqual(
      expect.arrayContaining(["Tina@Example.com", "tina@example.com", "tina"]),
    );
  });

  it("refuses a caller without an organization, even for a user without one", async () => {
    vi.mocked(getOrganizationContext).mockResolvedValue(null);
    mockPrisma.user.findUnique.mockResolvedValue(
      target({ organizationId: null }) as never,
    );

    const { status } = await parseResponse(await anonymize());

    expect(status).toBe(403);
    expect(mockPrisma.$transaction).not.toHaveBeenCalled();
    expect(mockPrisma.user.update).not.toHaveBeenCalled();
  });

  it("refuses an admin target and writes nothing", async () => {
    mockPrisma.user.findUnique.mockResolvedValue(
      target({ isadmin: true }) as never,
    );

    const { status } = await parseResponse(await anonymize());

    expect(status).toBe(400);
    expect(mockPrisma.$transaction).not.toHaveBeenCalled();
    expect(mockPrisma.sessions.deleteMany).not.toHaveBeenCalled();
  });

  it("refuses the caller's own account", async () => {
    mockPrisma.user.findUnique.mockResolvedValue(
      target({ userid: ADMIN_ID }) as never,
    );

    const { status } = await parseResponse(await anonymize(ADMIN_ID));

    expect(status).toBe(400);
    expect(mockPrisma.$transaction).not.toHaveBeenCalled();
  });

  it("refuses a target of another organisation with 404", async () => {
    mockPrisma.user.findUnique.mockResolvedValue(
      target({ organizationId: "other-org" }) as never,
    );

    const { status } = await parseResponse(await anonymize());

    expect(status).toBe(404);
    expect(mockPrisma.$transaction).not.toHaveBeenCalled();
    expect(mockPrisma.user.update).not.toHaveBeenCalled();
  });

  it("cancels pending requests and upcoming bookings, and frees a waiting asset", async () => {
    mockPrisma.itemRequest.findMany.mockResolvedValue([
      { entityType: "asset", entityId: "asset-1" },
    ] as never);
    mockPrisma.asset.findFirst.mockResolvedValue({
      statusType: { statustypename: "Pending" },
    } as never);
    mockPrisma.itemRequest.count.mockResolvedValue(0);
    mockPrisma.statusType.findFirst.mockResolvedValue({
      statustypeid: "available",
    } as never);

    const confirmed = { confirmHoldings: true };
    expect((await anonymize(TARGET_ID, confirmed)).status).toBe(200);

    expect(mockPrisma.itemRequest.updateMany).toHaveBeenCalledWith({
      where: { userId: TARGET_ID, status: "pending" },
      data: { status: "cancelled", updatedAt: expect.any(Date) },
    });
    expect(mockPrisma.asset.update).toHaveBeenCalledWith({
      where: { assetid: "asset-1" },
      data: expect.objectContaining({ statustypeid: "available" }),
    });
    expect(mockPrisma.assetReservation.updateMany).toHaveBeenCalledWith({
      where: {
        userId: TARGET_ID,
        OR: [
          { status: "pending" },
          { status: "approved", endDate: { gte: expect.any(Date) } },
        ],
      },
      data: { status: "cancelled" },
    });
  });

  it("answers 409 with what the person holds until it is confirmed", async () => {
    mockPrisma.userAssets.findMany.mockResolvedValueOnce([
      { asset: { assetname: "Laptop", assettag: "A-1" } },
    ] as never);

    const refused = await parseResponse<{ holdings: unknown }>(
      await anonymize(),
    );

    expect(refused.status).toBe(409);
    expect(refused.body.holdings).toEqual([
      { kind: "Asset", label: "Laptop (A-1)" },
    ]);
    expect(mockPrisma.$transaction).not.toHaveBeenCalled();

    const confirmed = await anonymize(TARGET_ID, { confirmHoldings: true });
    expect(confirmed.status).toBe(200);
    expect(mockPrisma.userAssets.deleteMany).not.toHaveBeenCalled();
  });

  it("removes invitations and mail, and redacts free text naming the person", async () => {
    mockPrisma.tickets.findMany.mockResolvedValue([
      { id: "t-1", title: "Laptop for Tina Target", description: null },
    ] as never);

    expect((await anonymize()).status).toBe(200);

    const address = { equals: "Tina@Example.com", mode: "insensitive" };
    expect(mockPrisma.teamInvitation.deleteMany).toHaveBeenCalledWith({
      where: { organizationId: ADMIN_ORG, email: address },
    });
    expect(mockPrisma.notification_queue.deleteMany).toHaveBeenCalledWith({
      where: {
        OR: [
          { userId: TARGET_ID },
          { recipient: address, user: { organizationId: ADMIN_ORG } },
          { recipient: address, userId: null, organizationId: ADMIN_ORG },
        ],
      },
    });
    expect(mockPrisma.tickets.updateMany).toHaveBeenCalledWith({
      where: {
        AND: [
          { user_tickets_createdByTouser: { organizationId: ADMIN_ORG } },
          { id: "t-1" },
        ],
      },
      data: { title: "Laptop for [Deleted] User" },
    });
  });

  it("leaves the name of a namesake, except on rows tied to the account", async () => {
    mockPrisma.user.findMany.mockResolvedValue([
      { firstname: "tina", lastname: "TARGET" },
    ] as never);
    mockPrisma.tickets.findMany.mockResolvedValue([
      {
        id: "t-own",
        createdBy: TARGET_ID,
        title: "Tina Target",
        description: null,
      },
      {
        id: "t-other",
        createdBy: ADMIN_ID,
        title: "Tina Target, tina@example.com",
        description: null,
      },
    ] as never);

    const { body } = await parseResponse<{ notice?: string }>(
      await anonymize(),
    );

    expect(
      mockPrisma.tickets.updateMany.mock.calls.map((call) => call[0]?.data),
    ).toEqual([
      { title: "[Deleted] User" },
      { title: "Tina Target, [removed]" },
    ]);
    expect(body.notice).toContain("same name");
  });

  it("treats a longer name that holds the whole name like a namesake", async () => {
    mockPrisma.user.findMany.mockResolvedValue([
      { firstname: "Mary Tina", lastname: "Target" },
    ] as never);
    mockPrisma.tickets.findMany.mockResolvedValue([
      {
        id: "t-other",
        createdBy: ADMIN_ID,
        title: "Laptop for Mary Tina Target",
        description: "tina@example.com",
      },
    ] as never);

    const { body } = await parseResponse<{ notice?: string }>(
      await anonymize(),
    );

    expect(
      mockPrisma.tickets.updateMany.mock.calls.map((call) => call[0]?.data),
    ).toEqual([{ description: "[removed]" }]);
    expect(body.notice).toContain("same name");
  });

  it("waits for other removals of the organization before it rereads", async () => {
    await anonymize();

    const [statement, key] = mockPrisma.$executeRaw.mock.calls[0];
    expect(String(statement)).toContain("pg_advisory_xact_lock");
    expect(key).toBe(ADMIN_ORG);
    expect(mockPrisma.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(
      mockPrisma.user.update.mock.invocationCallOrder[0],
    );
  });

  it("says nothing about names when there is no namesake", async () => {
    const { body } = await parseResponse<{ notice?: string }>(
      await anonymize(),
    );

    expect(body.notice).toBeUndefined();
  });

  it("goes through the log entries written while it ran", async () => {
    const late = {
      id: "log-late",
      userId: ADMIN_ID,
      entityId: null,
      details: JSON.stringify({ assignedTo: "Tina Target" }),
    };
    // Nothing is there until the transaction is through.
    mockPrisma.audit_logs.findMany.mockImplementation((async () =>
      mockPrisma.$transaction.mock.calls.length > 0 &&
      mockPrisma.user.update.mock.calls.length > 0
        ? [late]
        : []) as never);
    const before = Date.now();

    await anonymize();

    expect(
      mockPrisma.audit_logs.updateMany.mock.calls.map((call) => call[0]?.data),
    ).toContainEqual({ details: '{"assignedTo":"[Deleted] User"}' });
    const search = JSON.stringify(
      mockPrisma.audit_logs.findMany.mock.calls.map((call) => call[0]?.where),
    );
    const since = /"createdAt":{"gte":"([^"]+)"}/.exec(search)?.[1];
    expect(new Date(since!).getTime()).toBeLessThanOrEqual(before);
  });

  it("clears address and device of entries the person wrote meanwhile", async () => {
    await anonymize();

    const cleared = mockPrisma.audit_logs.updateMany.mock.calls
      .map((call) => call[0])
      .filter((args) => args?.data.ipAddress === null);
    expect(cleared).toHaveLength(2);
    expect(cleared[1]?.where).toEqual({
      ...cleared[0]?.where,
      createdAt: { gte: expect.any(Date) },
    });
  });

  it("tells the administrator when the newest entries could not be checked", async () => {
    mockPrisma.$transaction
      .mockImplementationOnce(((work: (tx: unknown) => unknown) =>
        work(mockPrisma)) as never)
      .mockRejectedValueOnce(new Error("timeout"));

    const { status, body } = await parseResponse<{ notice?: string }>(
      await anonymize(),
    );

    expect(status).toBe(200);
    expect(body.notice).toContain("newest entries of the audit log");
  });

  it("reads free text before the transaction opens", async () => {
    await anonymize();

    expect(mockPrisma.asset.findMany.mock.invocationCallOrder[0]).toBeLessThan(
      mockPrisma.$transaction.mock.invocationCallOrder[0],
    );
  });
});
