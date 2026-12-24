import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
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

vi.mock("@/lib/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));
vi.mock("@/lib/auth-utils", () => ({
  setUserPassword: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/audit-log", () => ({
  createAuditLog: vi.fn().mockResolvedValue(undefined),
  AUDIT_ACTIONS: { UPDATE: "UPDATE", CREATE: "CREATE" },
  AUDIT_ENTITIES: { TEAM_INVITATION: "team_invitation" },
}));
vi.mock("@/lib/user-email-query", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/user-email-query")>()),
  findUserByEmailInsensitive: vi.fn(),
}));
vi.mock("@/lib/tenant-limits", () => ({
  assertCapacity: vi.fn().mockResolvedValue(undefined),
  withCapacity: vi.fn(
    async (
      orgId: string | null,
      resource: string,
      write: (tx: unknown) => Promise<unknown>,
    ) => {
      const { assertCapacity } = await import("@/lib/tenant-limits");
      const { default: db } = await import("@/lib/prisma");
      await assertCapacity(db as never, orgId, resource as never);
      return write(db);
    },
  ),
}));

import { GET, POST } from "@/app/api/team/invite/[token]/route";
import prisma from "@/lib/prisma";
import { stubCloudMode } from "../../../../tests/setup/cloud-mode";
import { auth } from "@/lib/auth";
import { assertCapacity } from "@/lib/tenant-limits";
import { LimitError } from "@/lib/errors";
import { createAuditLog } from "@/lib/audit-log";
import { findUserByEmailInsensitive } from "@/lib/user-email-query";
import { setUserPassword } from "@/lib/auth-utils";
import { invalidateCacheByPrefix } from "@/lib/cache";

const mockPrisma = vi.mocked(prisma, true);
const mockGetSession = vi.mocked(auth.api.getSession);
const mockAssertCapacity = vi.mocked(assertCapacity);
const mockFindUser = vi.mocked(findUserByEmailInsensitive);
const mockAudit = vi.mocked(createAuditLog);

const INVITE_ORG = "org-b-uuid";
const OTHER_ORG = "org-a-uuid";
const INVITEE_EMAIL = "invitee@example.com";
const TOKEN = "invite-token-1";

type InviteStatus = "pending" | "accepted" | "revoked" | "cancelled";

function invitation(overrides: {
  status?: InviteStatus;
  expired?: boolean;
  roleOrganizationId?: string | null;
  organization?: { isActive: boolean; suspendedAt: Date | null };
}) {
  const {
    status = "pending",
    expired = false,
    roleOrganizationId = INVITE_ORG,
    organization = { isActive: true, suspendedAt: null },
  } = overrides;
  return {
    id: "invitation-uuid-1",
    email: INVITEE_EMAIL,
    status,
    token: TOKEN,
    invitedBy: "admin-uuid-b",
    expiresAt: new Date(Date.now() + (expired ? -1 : 1) * 60 * 60 * 1000),
    createdAt: new Date(),
    organization: { id: INVITE_ORG, name: "Org B", ...organization },
    role: {
      id: "role-b-uuid",
      name: "Technician",
      organizationId: roleOrganizationId,
    },
    inviter: { firstname: "Ada", lastname: "Admin" },
  };
}

const params = { params: Promise.resolve({ token: TOKEN }) };

function accept(body: Record<string, unknown> = {}) {
  return POST(
    createMockRequest(`/api/team/invite/${TOKEN}`, { method: "POST", body }),
    params,
  );
}

function signedInAs(email: string) {
  mockGetSession.mockResolvedValue({ user: { email } } as never);
}

function existingUserIn(organizationId: string | null) {
  mockFindUser.mockResolvedValue({ userid: "user-uuid-1", organizationId });
}

beforeEach(() => {
  stubCloudMode();
  vi.clearAllMocks();
  mockAssertCapacity.mockResolvedValue(undefined);
  mockPrisma.teamInvitation.findUnique.mockResolvedValue(
    invitation({}) as never,
  );
  mockFindUser.mockResolvedValue(null);
  mockPrisma.teamInvitation.updateMany.mockResolvedValue({ count: 1 } as never);
  mockGetSession.mockResolvedValue(null);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("invitation status validation", () => {
  it.each<InviteStatus>(["cancelled", "revoked", "accepted"])(
    "rejects a %s invitation on accept with 410",
    async (status) => {
      mockPrisma.teamInvitation.findUnique.mockResolvedValue(
        invitation({ status }) as never,
      );

      const { status: httpStatus } = await parseResponse(await accept());

      expect(httpStatus).toBe(410);
      expect(mockPrisma.user.create).not.toHaveBeenCalled();
      expect(mockPrisma.user.update).not.toHaveBeenCalled();
      expect(mockPrisma.teamInvitation.updateMany).not.toHaveBeenCalled();
    },
  );

  it("rejects a cancelled invitation on lookup with 410", async () => {
    mockPrisma.teamInvitation.findUnique.mockResolvedValue(
      invitation({ status: "cancelled" }) as never,
    );

    const res = await GET(
      createMockRequest(`/api/team/invite/${TOKEN}`),
      params,
    );

    expect(res.status).toBe(410);
  });

  it("rejects an expired pending invitation with 410", async () => {
    mockPrisma.teamInvitation.findUnique.mockResolvedValue(
      invitation({ expired: true }) as never,
    );

    const { status } = await parseResponse(await accept());

    expect(status).toBe(410);
  });

  it("rejects an invitation whose role belongs to another org with 410", async () => {
    mockPrisma.teamInvitation.findUnique.mockResolvedValue(
      invitation({ roleOrganizationId: OTHER_ORG }) as never,
    );

    const { status } = await parseResponse(await accept());

    expect(status).toBe(410);
    expect(mockPrisma.user.create).not.toHaveBeenCalled();
    expect(mockPrisma.user.update).not.toHaveBeenCalled();
    expect(mockPrisma.userRole.upsert).not.toHaveBeenCalled();
    expect(mockPrisma.teamInvitation.updateMany).not.toHaveBeenCalled();
  });

  it("rejects such an invitation on lookup too", async () => {
    mockPrisma.teamInvitation.findUnique.mockResolvedValue(
      invitation({ roleOrganizationId: OTHER_ORG }) as never,
    );

    const res = await GET(
      createMockRequest(`/api/team/invite/${TOKEN}`),
      params,
    );

    expect(res.status).toBe(410);
  });

  it("still accepts an invitation with a global role", async () => {
    mockPrisma.teamInvitation.findUnique.mockResolvedValue(
      invitation({ roleOrganizationId: null }) as never,
    );
    existingUserIn(INVITE_ORG);
    signedInAs(INVITEE_EMAIL);

    const { status } = await parseResponse(await accept());

    expect(status).toBe(200);
    expect(mockPrisma.userRole.upsert).toHaveBeenCalledTimes(1);
  });

  it("does not expose the role's organization on lookup", async () => {
    const res = await GET(
      createMockRequest(`/api/team/invite/${TOKEN}`),
      params,
    );
    const { status, body } = await parseResponse<{
      role: Record<string, unknown>;
    }>(res);

    expect(status).toBe(200);
    expect(body.role).toEqual({ id: "role-b-uuid", name: "Technician" });
  });

  it("does not expose the organization's lock state on lookup", async () => {
    const res = await GET(
      createMockRequest(`/api/team/invite/${TOKEN}`),
      params,
    );
    const { body } = await parseResponse<{
      organization: Record<string, unknown>;
    }>(res);

    expect(body.organization).toEqual({ id: INVITE_ORG, name: "Org B" });
  });

  describe("organization lock state", () => {
    const DAY_MS = 24 * 60 * 60 * 1000;
    const states = {
      "operator-locked": { isActive: false, suspendedAt: null },
      "billing read-only": {
        isActive: true,
        suspendedAt: new Date(Date.now() - 2 * DAY_MS),
      },
      "billing locked-out": {
        isActive: true,
        suspendedAt: new Date(Date.now() - 30 * DAY_MS),
      },
    };

    it.each(Object.entries(states))(
      "rejects accepting an invitation into a %s organization with 403",
      async (_label, organization) => {
        mockPrisma.teamInvitation.findUnique.mockResolvedValue(
          invitation({ organization }) as never,
        );

        const { status } = await parseResponse(
          await accept({
            firstname: "New",
            lastname: "User",
            password: "a-very-long-password",
          }),
        );

        expect(status).toBe(403);
        expect(mockPrisma.user.create).not.toHaveBeenCalled();
        expect(mockPrisma.user.update).not.toHaveBeenCalled();
        expect(mockPrisma.teamInvitation.updateMany).not.toHaveBeenCalled();
      },
    );

    it("rejects the lookup for an unavailable organization too", async () => {
      mockPrisma.teamInvitation.findUnique.mockResolvedValue(
        invitation({ organization: states["operator-locked"] }) as never,
      );

      const res = await GET(
        createMockRequest(`/api/team/invite/${TOKEN}`),
        params,
      );

      expect(res.status).toBe(403);
    });
  });

  it("returns 404 for an unknown token", async () => {
    mockPrisma.teamInvitation.findUnique.mockResolvedValue(null);

    const { status } = await parseResponse(await accept());

    expect(status).toBe(404);
  });
});

describe("accepting as an existing user", () => {
  it("requires a session for the invited email", async () => {
    existingUserIn(OTHER_ORG);
    signedInAs("someone-else@example.com");

    const { status } = await parseResponse(await accept());

    expect(status).toBe(401);
    expect(mockPrisma.user.update).not.toHaveBeenCalled();
  });

  it("refuses a member of another organisation with 409 before any write", async () => {
    existingUserIn(OTHER_ORG);
    signedInAs(INVITEE_EMAIL);

    const { status, body } = await parseResponse<{ error: string }>(
      await accept(),
    );

    expect(status).toBe(409);
    expect(body.error).toBe(
      "This account already belongs to another organisation. Ask your current administrator to remove you first.",
    );
    expect(mockPrisma.$transaction).not.toHaveBeenCalled();
    expect(mockPrisma.user.update).not.toHaveBeenCalled();
    expect(mockPrisma.userRole.deleteMany).not.toHaveBeenCalled();
    expect(mockPrisma.userRole.upsert).not.toHaveBeenCalled();
    expect(mockPrisma.teamInvitation.updateMany).not.toHaveBeenCalled();
    expect(mockAudit).not.toHaveBeenCalled();
  });

  it("still requires the matching session before revealing the conflict", async () => {
    existingUserIn(OTHER_ORG);
    signedInAs("someone-else@example.com");

    const { status } = await parseResponse(await accept());

    expect(status).toBe(401);
  });

  it("finds the account whatever the capitalisation of the stored address", async () => {
    existingUserIn(INVITE_ORG);
    signedInAs("Invitee@Example.com");

    const { status } = await parseResponse(await accept());

    expect(status).toBe(200);
    expect(mockFindUser).toHaveBeenCalledWith(INVITEE_EMAIL);
    expect(mockPrisma.user.create).not.toHaveBeenCalled();
    expect(mockPrisma.userRole.upsert).toHaveBeenCalledTimes(1);
  });

  it("moves a user without an organization the same way", async () => {
    existingUserIn(null);
    signedInAs(INVITEE_EMAIL);

    const { status } = await parseResponse(await accept());

    expect(status).toBe(200);
    expect(mockPrisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          organizationId: INVITE_ORG,
          isadmin: false,
        }),
      }),
    );
    expect(mockPrisma.userRole.deleteMany).toHaveBeenCalledTimes(1);
  });

  it("does not demote or strip roles of a user already in the invite's org", async () => {
    existingUserIn(INVITE_ORG);
    signedInAs(INVITEE_EMAIL);

    const { status } = await parseResponse(await accept());

    expect(status).toBe(200);
    expect(mockPrisma.user.update).not.toHaveBeenCalled();
    expect(mockPrisma.userRole.deleteMany).not.toHaveBeenCalled();
    expect(mockPrisma.userRole.upsert).toHaveBeenCalledTimes(1);
    expect(mockAssertCapacity).not.toHaveBeenCalled();
  });

  it("returns 403 and changes nothing when the invite's org is at its user limit", async () => {
    existingUserIn(null);
    signedInAs(INVITEE_EMAIL);
    mockAssertCapacity.mockRejectedValue(new LimitError("users", 5));

    const { status, body } = await parseResponse<Record<string, unknown>>(
      await accept(),
    );

    expect(status).toBe(403);
    expect(body).toMatchObject({ code: "limit_reached", resource: "users" });
    expect(String(body.error)).not.toMatch(/plan|upgrade/i);
    expect(mockAssertCapacity).toHaveBeenCalledWith(
      expect.anything(),
      INVITE_ORG,
      "users",
    );
    // The seat check runs inside the transaction, so the claim is rolled back
    // with it and nothing else is written.
    expect(mockPrisma.user.update).not.toHaveBeenCalled();
    expect(mockPrisma.userRole.deleteMany).not.toHaveBeenCalled();
  });
});

describe("double submit", () => {
  const newUserBody = {
    firstname: "New",
    lastname: "Person",
    password: "SecurePass123!",
  };

  it("claims the pending invitation conditionally and records the acceptance", async () => {
    existingUserIn(INVITE_ORG);
    signedInAs(INVITEE_EMAIL);

    await accept();

    expect(mockPrisma.teamInvitation.updateMany).toHaveBeenCalledWith({
      where: { id: "invitation-uuid-1", status: "pending" },
      data: { status: "accepted", acceptedAt: expect.any(Date) },
    });
  });

  it("treats an already claimed invitation as used and writes nothing else (existing user)", async () => {
    existingUserIn(null);
    signedInAs(INVITEE_EMAIL);
    mockPrisma.teamInvitation.updateMany.mockResolvedValue({
      count: 0,
    } as never);

    const { status } = await parseResponse(await accept());

    expect(status).toBe(410);
    expect(mockPrisma.user.update).not.toHaveBeenCalled();
    expect(mockPrisma.userRole.upsert).not.toHaveBeenCalled();
    expect(mockAudit).not.toHaveBeenCalled();
  });

  it("treats an already claimed invitation as used and creates no user (new user)", async () => {
    mockPrisma.teamInvitation.updateMany.mockResolvedValue({
      count: 0,
    } as never);

    const { status } = await parseResponse(await accept(newUserBody));

    expect(status).toBe(410);
    expect(mockPrisma.user.create).not.toHaveBeenCalled();
    expect(mockAudit).not.toHaveBeenCalled();
  });

  it("gives the invitation back when creating the new user fails", async () => {
    mockPrisma.user.create.mockRejectedValue(new Error("db down"));

    const { status } = await parseResponse(await accept(newUserBody));

    expect(status).toBe(500);
    expect(mockPrisma.teamInvitation.updateMany).toHaveBeenLastCalledWith({
      where: { id: "invitation-uuid-1", status: "accepted" },
      data: { status: "pending", acceptedAt: null },
    });
  });
});

describe("audit entry on accept", () => {
  it("records the acceptance with invitation id and role only", async () => {
    existingUserIn(INVITE_ORG);
    signedInAs(INVITEE_EMAIL);

    await accept();

    expect(mockAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: "user-uuid-1",
        entity: "team_invitation",
        entityId: "invitation-uuid-1",
        details: {
          event: "accepted",
          invitationId: "invitation-uuid-1",
          role: "Technician",
        },
      }),
    );
  });
});

describe("accepting as a new user", () => {
  const newUserBody = {
    firstname: "New",
    lastname: "Person",
    password: "SecurePass123!",
  };

  it("creates the user in the invite's org as a non-admin", async () => {
    mockPrisma.user.create.mockResolvedValue({
      userid: "new-user-uuid",
    } as never);

    const { status } = await parseResponse(await accept(newUserBody));

    expect(status).toBe(200);
    expect(mockAssertCapacity).toHaveBeenCalledWith(
      expect.anything(),
      INVITE_ORG,
      "users",
    );
    expect(mockPrisma.user.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        organizationId: INVITE_ORG,
        isadmin: false,
        email: INVITEE_EMAIL,
      }),
    });
  });

  it("returns 403 and creates nothing when the invite's org is at its user limit", async () => {
    mockAssertCapacity.mockRejectedValue(new LimitError("users", 5));

    const { status, body } = await parseResponse<Record<string, unknown>>(
      await accept(newUserBody),
    );

    expect(status).toBe(403);
    expect(body).toMatchObject({ code: "limit_reached", resource: "users" });
    expect(mockPrisma.user.create).not.toHaveBeenCalled();
    // The claimed invitation is given back so it can be used again.
    expect(mockPrisma.teamInvitation.updateMany).toHaveBeenLastCalledWith({
      where: { id: expect.any(String), status: "accepted" },
      data: { status: "pending", acceptedAt: null },
    });
  });
});

describe("an invited account that has no password yet", () => {
  const newPassword = {
    firstname: "Ina",
    lastname: "Invitee",
    password: "a-long-enough-password",
  };

  beforeEach(() => {
    existingUserIn(INVITE_ORG);
    mockPrisma.user.findFirst.mockResolvedValue({
      userid: "user-uuid-1",
    } as never);
  });

  it("takes the link as proof and sets the password", async () => {
    const { status } = await parseResponse(await accept(newPassword));

    expect(status).toBe(200);
    expect(mockPrisma.user.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          userid: "user-uuid-1",
          organizationId: INVITE_ORG,
          authProvider: "local",
          isActive: true,
          OR: [
            { accessExpiresAt: null },
            { accessExpiresAt: { gt: expect.any(Date) } },
          ],
          password: null,
          accounts: { none: {} },
        },
      }),
    );
    expect(mockPrisma.user.update).toHaveBeenCalledWith({
      where: { userid: "user-uuid-1", organizationId: INVITE_ORG },
      data: { firstname: "Ina", lastname: "Invitee" },
    });
    expect(setUserPassword).toHaveBeenCalledWith(
      "user-uuid-1",
      newPassword.password,
      expect.anything(),
    );
    expect(mockPrisma.user.create).not.toHaveBeenCalled();
  });

  it("asks for a password of at least 12 characters", async () => {
    const { status, body } = await parseResponse<{ error: string }>(
      await accept({ ...newPassword, password: "elevenchars" }),
    );

    expect(status).toBe(400);
    expect(body.error).toBe("Password must be at least 12 characters");
    expect(setUserPassword).not.toHaveBeenCalled();
    expect(mockPrisma.teamInvitation.updateMany).not.toHaveBeenCalled();
  });

  it("still asks any other account to sign in", async () => {
    mockPrisma.user.findFirst.mockResolvedValue(null);

    const { status } = await parseResponse(await accept(newPassword));

    expect(status).toBe(401);
    expect(setUserPassword).not.toHaveBeenCalled();
  });
});

describe("the user list after acceptance", () => {
  const body = {
    firstname: "Ina",
    lastname: "Invitee",
    password: "a-long-enough-password",
  };

  it.each([
    ["a first password", true],
    ["a new account", false],
  ])("is refreshed after %s", async (_label, accountExists) => {
    if (accountExists) {
      existingUserIn(INVITE_ORG);
      mockPrisma.user.findFirst.mockResolvedValue({
        userid: "user-uuid-1",
      } as never);
    } else {
      mockPrisma.user.create.mockResolvedValue({
        userid: "new-user-uuid",
      } as never);
    }

    const { status } = await parseResponse(await accept(body));

    expect(status).toBe(200);
    expect(invalidateCacheByPrefix).toHaveBeenCalledWith("users");
    expect(invalidateCacheByPrefix).toHaveBeenCalledWith("user_count");
  });

  it.each([
    ["firstname", "First name must be 100 characters or less"],
    ["lastname", "Last name must be 100 characters or less"],
  ])("refuses a %s of more than 100 characters", async (field, message) => {
    const { status, body: answer } = await parseResponse<{ error: string }>(
      await accept({ ...body, [field]: "a".repeat(101) }),
    );

    expect(status).toBe(400);
    expect(answer.error).toBe(message);
    expect(mockPrisma.user.create).not.toHaveBeenCalled();
    expect(mockPrisma.teamInvitation.updateMany).not.toHaveBeenCalled();
  });
});
