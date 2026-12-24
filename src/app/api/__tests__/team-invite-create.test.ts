import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  createMockRequest,
  parseResponse,
} from "../../../../tests/setup/test-helpers";

vi.mock("@/lib/prisma");
vi.mock("@/lib/api-auth");
vi.mock("@/lib/logger");
vi.mock("@/lib/audit-log", () => ({
  createAuditLog: vi.fn().mockResolvedValue(undefined),
  AUDIT_ACTIONS: { UPDATE: "UPDATE", CREATE: "CREATE" },
  AUDIT_ENTITIES: { TEAM_INVITATION: "team_invitation" },
}));
vi.mock("@/lib/email/service", () => ({
  sendEmail: vi.fn().mockResolvedValue({ success: true }),
}));
vi.mock("@/lib/tenant-limits", () => ({
  requireUserCapacity: vi.fn().mockResolvedValue(undefined),
}));

import { GET, POST, PUT } from "@/app/api/team/invite/route";
import prisma from "@/lib/prisma";
import { createAuditLog } from "@/lib/audit-log";
import { LimitError } from "@/lib/errors";
import { requireUserCapacity } from "@/lib/tenant-limits";

const INVITATION_ID = "aaaaaaaa-0000-4000-8000-000000000001";
const mockPrisma = vi.mocked(prisma, true);

// Matches the organizationId of the default mocked admin in lib/__mocks__/api-auth.
const ADMIN_ORG = "org-uuid-001";
const OWN_ROLE = "bbbbbbbb-0000-4000-8000-000000000001";
const GLOBAL_ROLE = "bbbbbbbb-0000-4000-8000-000000000002";
const FOREIGN_ROLE = "bbbbbbbb-0000-4000-8000-000000000003";

const roleTable = [
  { id: OWN_ROLE, organizationId: ADMIN_ORG },
  { id: GLOBAL_ROLE, organizationId: null },
  { id: FOREIGN_ROLE, organizationId: "other-org-uuid" },
];

type RoleWhere = {
  id: string;
  OR: { organizationId: string | null }[];
};

/** Answers role.findFirst by evaluating the route's where against roleTable. */
function stubRoleTable() {
  mockPrisma.role.findFirst.mockImplementation(((args: { where: RoleWhere }) =>
    Promise.resolve(
      roleTable.find(
        (role) =>
          role.id === args.where.id &&
          args.where.OR.some((c) => c.organizationId === role.organizationId),
      ) ?? null,
    )) as never);
}

function invite(body: Record<string, unknown>) {
  return POST(createMockRequest("/api/team/invite", { method: "POST", body }));
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireUserCapacity).mockResolvedValue(undefined);
  mockPrisma.teamInvitation.findFirst.mockResolvedValue(null);
  stubRoleTable();
  mockPrisma.teamInvitation.create.mockResolvedValue({
    id: INVITATION_ID,
    token: "secret-token",
    organization: { name: "Org" },
    role: { name: "Technician" },
    inviter: { firstname: "Ada", lastname: "Admin" },
  } as never);
});

describe("POST /api/team/invite", () => {
  it("rejects another org's role with 400", async () => {
    const { status } = await parseResponse(
      await invite({ email: "new@example.com", roleId: FOREIGN_ROLE }),
    );

    expect(status).toBe(400);
    expect(mockPrisma.role.findFirst).toHaveBeenCalledWith({
      where: {
        id: FOREIGN_ROLE,
        OR: [{ organizationId: ADMIN_ORG }, { organizationId: null }],
      },
    });
    expect(mockPrisma.teamInvitation.create).not.toHaveBeenCalled();
  });

  it("rejects an unknown roleId with 400", async () => {
    const { status } = await parseResponse(
      await invite({ email: "new@example.com", roleId: "does-not-exist" }),
    );

    expect(status).toBe(400);
    expect(mockPrisma.teamInvitation.create).not.toHaveBeenCalled();
  });

  it("accepts a global role", async () => {
    const { status } = await parseResponse(
      await invite({ email: "new@example.com", roleId: GLOBAL_ROLE }),
    );

    expect(status).toBe(201);
    expect(mockPrisma.teamInvitation.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ roleId: GLOBAL_ROLE }),
      }),
    );
  });

  it("rejects a non-string roleId with 400 instead of querying with it", async () => {
    const { status } = await parseResponse(
      await invite({ email: "new@example.com", roleId: { not: "" } }),
    );

    expect(status).toBe(400);
    expect(mockPrisma.role.findFirst).not.toHaveBeenCalled();
    expect(mockPrisma.teamInvitation.create).not.toHaveBeenCalled();
  });

  it("creates the invitation when the role belongs to the inviter's org", async () => {
    const { status, body } = await parseResponse<Record<string, unknown>>(
      await invite({ email: "new@example.com", roleId: OWN_ROLE }),
    );

    expect(status).toBe(201);
    expect(body).not.toHaveProperty("token");
    expect(mockPrisma.teamInvitation.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          roleId: OWN_ROLE,
          organizationId: ADMIN_ORG,
        }),
      }),
    );
  });

  it("creates a role-less invitation without a role lookup", async () => {
    const { status } = await parseResponse(
      await invite({ email: "new@example.com" }),
    );

    expect(status).toBe(201);
    expect(mockPrisma.role.findFirst).not.toHaveBeenCalled();
  });
});

describe("audit entries", () => {
  it("records a created invitation without the invited address", async () => {
    await invite({ email: "new@example.com" });

    expect(createAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        entity: "team_invitation",
        entityId: INVITATION_ID,
        details: { invitationId: INVITATION_ID, role: "Technician" },
      }),
    );
  });

  it("does not look at other organisations when creating", async () => {
    await invite({ email: "new@example.com" });

    expect(mockPrisma.user.findFirst).not.toHaveBeenCalled();
  });

  it("records a cancelled invitation", async () => {
    mockPrisma.teamInvitation.findFirst.mockResolvedValue({
      id: INVITATION_ID,
      status: "pending",
    } as never);
    mockPrisma.teamInvitation.update.mockResolvedValue({} as never);

    const { status } = await parseResponse(
      await PUT(
        createMockRequest("/api/team/invite", {
          method: "PUT",
          body: { id: INVITATION_ID, status: "cancelled" },
        }),
      ),
    );

    expect(status).toBe(200);
    expect(createAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        entityId: INVITATION_ID,
        details: { event: "cancelled", invitationId: INVITATION_ID },
      }),
    );
  });
});

describe("token exposure", () => {
  it("lists invitations without selecting the token", async () => {
    mockPrisma.teamInvitation.findMany.mockResolvedValue([
      { id: INVITATION_ID, email: "a@example.com" },
    ] as never);

    const { status, body } = await parseResponse<Record<string, unknown>[]>(
      await GET(),
    );

    expect(status).toBe(200);
    const [args] = mockPrisma.teamInvitation.findMany.mock.calls[0] as [
      { select: Record<string, unknown>; include?: unknown },
    ];
    expect(args.select).not.toHaveProperty("token");
    expect(args.select).toMatchObject({
      id: true,
      email: true,
      status: true,
      roleId: true,
      expiresAt: true,
      acceptedAt: true,
      createdAt: true,
    });
    expect(args.include).toBeUndefined();
    expect(body[0]).not.toHaveProperty("token");
  });

  it("does not return the token when an invitation is cancelled", async () => {
    mockPrisma.teamInvitation.findFirst.mockResolvedValue({
      id: INVITATION_ID,
      status: "pending",
    } as never);
    mockPrisma.teamInvitation.update.mockResolvedValue({
      id: INVITATION_ID,
      status: "cancelled",
      token: "secret-token",
    } as never);

    const { body } = await parseResponse<Record<string, unknown>>(
      await PUT(
        createMockRequest("/api/team/invite", {
          method: "PUT",
          body: { id: INVITATION_ID, status: "cancelled" },
        }),
      ),
    );

    expect(body).not.toHaveProperty("token");
  });
});

describe("POST /api/team/invite user limit", () => {
  it("checks the seats of the inviter's organization", async () => {
    await invite({ email: "new@example.com" });

    expect(requireUserCapacity).toHaveBeenCalledWith(ADMIN_ORG);
  });

  it("answers 403 limit_reached and creates no invitation when the organization is full", async () => {
    vi.mocked(requireUserCapacity).mockRejectedValue(
      new LimitError("users", 3),
    );

    const { status, body } = await parseResponse<Record<string, unknown>>(
      await invite({ email: "new@example.com" }),
    );

    expect(status).toBe(403);
    expect(body).toMatchObject({
      code: "limit_reached",
      resource: "users",
      max: 3,
    });
    expect(String(body.error)).not.toMatch(/plan|upgrade/i);
    expect(mockPrisma.teamInvitation.create).not.toHaveBeenCalled();
  });
});
