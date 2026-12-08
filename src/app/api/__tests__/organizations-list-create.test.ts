import { Prisma } from "@prisma/client";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { createMockRequest } from "../../../../tests/setup/test-helpers";
import { expectAllowListSelect } from "./org-select-assertions";

vi.mock("@/lib/prisma");
vi.mock("@/lib/api-auth");
vi.mock("@/lib/logger");
vi.mock("@/lib/audit-log", () => ({
  createAuditLog: vi.fn(),
  AUDIT_ACTIONS: { CREATE: "CREATE" },
}));

vi.mock("@/lib/super-admin", () => ({
  isSuperAdmin: vi.fn(),
  getSuperAdminEmails: vi.fn().mockReturnValue([]),
}));
vi.mock("@/lib/magic-link", () => ({
  sendSetPasswordLink: vi.fn().mockResolvedValue(true),
}));
vi.mock("@/lib/control-plane/events", () => ({ notifyOrgCreated: vi.fn() }));

import { GET, POST } from "@/app/api/organizations/route";
import prisma from "@/lib/prisma";
import { requirePermission } from "@/lib/api-auth";
import { isSuperAdmin } from "@/lib/super-admin";
import { sendSetPasswordLink } from "@/lib/magic-link";
import { notifyOrgCreated } from "@/lib/control-plane/events";
import { createAuditLog } from "@/lib/audit-log";

const mockPrisma = vi.mocked(prisma, true);
const mockIsSuperAdmin = vi.mocked(isSuperAdmin);

beforeEach(() => {
  vi.clearAllMocks();
  mockIsSuperAdmin.mockResolvedValue(false);
  mockPrisma.organization.findMany.mockResolvedValue([]);
  mockPrisma.organization.count.mockResolvedValue(0);
  mockPrisma.organization.findUnique.mockResolvedValue(null);
  mockPrisma.organization.create.mockResolvedValue({
    id: "org-new",
    name: "New",
    slug: "new",
  } as never);
});

describe("GET /api/organizations", () => {
  it("selects only tenant-visible fields without pagination", async () => {
    await GET(createMockRequest("/api/organizations"));
    expectAllowListSelect(mockPrisma.organization.findMany.mock.calls[0][0]);
  });

  it("selects only tenant-visible fields with pagination", async () => {
    await GET(createMockRequest("/api/organizations?page=1"));
    expectAllowListSelect(mockPrisma.organization.findMany.mock.calls[0][0]);
  });

  it("still returns the relation counts the settings UI reads", async () => {
    await GET(createMockRequest("/api/organizations"));
    const args = mockPrisma.organization.findMany.mock.calls[0][0] as {
      select: { _count: unknown };
    };
    expect(args.select._count).toEqual({
      select: {
        users: { where: { isActive: true } },
        assets: true,
        departments: true,
      },
    });
  });
});

describe("GET /api/organizations for an org-less caller", () => {
  beforeEach(() => {
    vi.mocked(requirePermission).mockResolvedValueOnce({
      id: "user-1",
      email: "orgless@test.com",
      organizationId: null,
    } as never);
  });

  it("returns an empty list instead of every tenant", async () => {
    const res = await GET(createMockRequest("/api/organizations"));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([]);
    expect(mockPrisma.organization.findMany).not.toHaveBeenCalled();
  });

  it("returns an empty page when paginated", async () => {
    const res = await GET(createMockRequest("/api/organizations?page=1"));

    expect(res.status).toBe(200);
    expect(mockPrisma.organization.findMany).not.toHaveBeenCalled();
    expect(mockPrisma.organization.count).not.toHaveBeenCalled();
  });

  it("lists all organizations for a super-admin", async () => {
    mockIsSuperAdmin.mockResolvedValue(true);

    await GET(createMockRequest("/api/organizations"));

    expect(mockIsSuperAdmin).toHaveBeenCalledWith(
      expect.objectContaining({ email: "orgless@test.com" }),
    );
    expect(mockPrisma.organization.findMany).toHaveBeenCalledTimes(1);
    expect(mockPrisma.organization.findMany.mock.calls[0][0]?.where).toEqual(
      {},
    );
  });
});

describe("POST /api/organizations", () => {
  const body = {
    name: "New",
    slug: "new",
    admin: { firstname: "Ada", lastname: "Admin", email: "Ada@New.test" },
  };

  function post(payload: Record<string, unknown> = body) {
    return POST(
      createMockRequest("/api/organizations", {
        method: "POST",
        body: payload,
      }),
    );
  }

  beforeEach(() => {
    mockPrisma.user.create.mockResolvedValue({ userid: "user-new" } as never);
    vi.mocked(sendSetPasswordLink).mockResolvedValue(true);
  });

  it("returns only tenant-visible fields of the created organization", async () => {
    const res = await post();

    expect(res.status).toBe(201);
    expectAllowListSelect(mockPrisma.organization.create.mock.calls[0][0]);
    const json = await res.json();
    expect(json).toMatchObject({
      id: "org-new",
      firstAdmin: { userid: "user-new", email: "ada@new.test" },
      setPasswordLinkSent: true,
    });
  });

  it("creates the first admin without a password and announces the organization", async () => {
    await post();

    expect(mockPrisma.user.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          email: "ada@new.test",
          isadmin: true,
          organizationId: "org-new",
          password: null,
        }),
      }),
    );
    expect(mockPrisma.accounts.create).not.toHaveBeenCalled();
    expect(notifyOrgCreated).toHaveBeenCalledTimes(1);
    expect(sendSetPasswordLink).toHaveBeenCalledWith(
      expect.objectContaining({ userId: "user-new", email: "ada@new.test" }),
    );
  });

  it("still answers 201 and says so when the set-password mail did not go out", async () => {
    vi.mocked(sendSetPasswordLink).mockResolvedValue(false);

    const res = await post();

    expect(res.status).toBe(201);
    expect((await res.json()).setPasswordLinkSent).toBe(false);
  });

  it("records the creation in the audit log without the admin's address", async () => {
    await post();

    const entry = vi.mocked(createAuditLog).mock.calls[0][0];
    expect(entry).toMatchObject({
      entity: "Organization",
      entityId: "org-new",
      details: { firstAdminUserId: "user-new", setPasswordLinkSent: true },
    });
    expect(JSON.stringify(entry)).not.toContain("ada@new.test");
  });

  it("requires the first admin", async () => {
    const res = await post({ name: "New", slug: "new" });

    expect(res.status).toBe(400);
    expect(mockPrisma.organization.create).not.toHaveBeenCalled();
  });

  it("refuses an address another user already holds, before creating anything", async () => {
    mockPrisma.$queryRaw.mockResolvedValueOnce([{ count: 1 }] as never);

    const res = await post();

    expect(res.status).toBe(409);
    expect(mockPrisma.organization.create).not.toHaveBeenCalled();
    expect(notifyOrgCreated).not.toHaveBeenCalled();
  });

  it("answers 409 when a concurrent creation takes the slug or the address", async () => {
    mockPrisma.$transaction.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError("unique", {
        code: "P2002",
        clientVersion: "test",
      }),
    );

    const res = await post();

    expect(res.status).toBe(409);
    expect(notifyOrgCreated).not.toHaveBeenCalled();
  });

  it("refuses an existing slug", async () => {
    mockPrisma.organization.findUnique.mockResolvedValue({ id: "x" } as never);

    const res = await post();

    expect(res.status).toBe(400);
    expect(mockPrisma.organization.create).not.toHaveBeenCalled();
  });
});
