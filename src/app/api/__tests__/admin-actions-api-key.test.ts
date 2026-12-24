import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { stubCloudMode } from "../../../../tests/setup/cloud-mode";
import {
  createMockRequest,
  parseResponse,
} from "../../../../tests/setup/test-helpers";

vi.mock("@/lib/prisma");
vi.mock("@/lib/api-auth");
vi.mock("@/lib/logger");
vi.mock("@/lib/audit-log", () => ({
  createAuditLog: vi.fn().mockResolvedValue(undefined),
  AUDIT_ACTIONS: { CREATE: "CREATE", DELETE: "DELETE", UPDATE: "UPDATE" },
  AUDIT_ENTITIES: { USER: "user" },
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
vi.mock("@/lib/magic-link", () => ({
  sendSetPasswordLink: vi.fn().mockResolvedValue(true),
}));
vi.mock("@/lib/auth-utils", () => ({
  hashPassword: vi.fn().mockResolvedValue("hashed"),
}));
vi.mock("@/lib/email-ownership", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/email-ownership")>()),
  assertEmailAssignable: vi.fn(async (email: string) => email),
}));
vi.mock("@/lib/organization-context", () => ({
  getOrganizationContext: vi.fn().mockResolvedValue({
    organization: { id: "org-uuid-001", name: "Org" },
  }),
  scopeToOrganization: vi.fn((where: object) => ({
    ...where,
    organizationId: "org-uuid-001",
  })),
}));
vi.mock("@/lib/entitlements", () => ({
  getEffectiveEntitlements: vi.fn().mockResolvedValue({
    features: [],
    maxAssets: null,
    maxUsers: null,
  }),
}));
vi.mock("@/lib/org-references", () => ({
  findForeignReference: vi.fn().mockResolvedValue(null),
  foreignReferenceError: vi.fn(),
}));

import { POST as addUser } from "@/app/api/user/addUser/route";
import { PUT, DELETE } from "@/app/api/procurement/requests/[id]/route";
import prisma from "@/lib/prisma";
import { getEffectiveEntitlements } from "@/lib/entitlements";
import { requirePermission } from "@/lib/api-auth";

const mockPrisma = vi.mocked(prisma, true);

function caller(overrides: Record<string, unknown>) {
  vi.mocked(requirePermission).mockResolvedValue({
    id: "caller-uuid",
    email: "caller@example.com",
    organizationId: "org-uuid-001",
    orgStatus: "active",
    isAdmin: false,
    ...overrides,
  } as never);
}

const newUser = (body: Record<string, unknown>) =>
  addUser(
    createMockRequest("/api/user/addUser", {
      method: "POST",
      body: {
        username: "newbie",
        firstname: "New",
        lastname: "User",
        password: "a-long-enough-password-1",
        email: "newbie@example.com",
        ...body,
      },
    }),
  );

beforeEach(() => {
  vi.clearAllMocks();
  mockPrisma.user.create.mockResolvedValue({
    userid: "created-uuid",
    firstname: "New",
    lastname: "User",
  } as never);
  mockPrisma.user.findUnique.mockResolvedValue(null);
});

describe("POST /api/user/addUser administrators", () => {
  it("refuses isadmin from a non-admin session holding user:create", async () => {
    caller({ isAdmin: false });

    const { status, body } = await parseResponse<{ error: string }>(
      await newUser({ isadmin: true }),
    );

    expect(status).toBe(403);
    expect(body.error).toBe("Only administrators can create administrators");
    expect(mockPrisma.user.create).not.toHaveBeenCalled();
  });

  it("lets an admin session create an administrator", async () => {
    caller({ isAdmin: true });

    const { status } = await parseResponse(await newUser({ isadmin: true }));

    expect(status).toBe(201);
    expect(mockPrisma.user.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ isadmin: true }),
    });
  });

  it("refuses isadmin from the API key of an admin", async () => {
    caller({ isAdmin: true, apiKeyId: "key-1", apiKeyScopes: ["user:create"] });

    const { status } = await parseResponse(await newUser({ isadmin: true }));

    expect(status).toBe(403);
    expect(mockPrisma.user.create).not.toHaveBeenCalled();
  });

  it("lets the same key create an ordinary user", async () => {
    caller({ isAdmin: true, apiKeyId: "key-1", apiKeyScopes: ["user:create"] });

    const { status } = await parseResponse(await newUser({}));

    expect(status).toBe(201);
    expect(mockPrisma.user.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ isadmin: false }),
    });
  });
});

describe("procurement draft edits by an admin's API key", () => {
  const params = { params: Promise.resolve({ id: "pr-1" }) };
  const draftOfSomeoneElse = {
    id: "pr-1",
    status: "draft",
    requesterId: "someone-else",
    title: "Laptops",
    items: [],
  };

  beforeEach(() => {
    mockPrisma.purchaseRequest.findFirst.mockResolvedValue(
      draftOfSomeoneElse as never,
    );
  });

  it("cannot edit another user's draft", async () => {
    caller({ isAdmin: true, apiKeyId: "key-1" });

    const res = await PUT(
      createMockRequest("/api/procurement/requests/pr-1", {
        method: "PUT",
        body: { title: "Changed" },
      }),
      params,
    );

    expect(res.status).toBe(403);
    expect(mockPrisma.purchaseRequest.updateMany).not.toHaveBeenCalled();
  });

  it("cannot delete another user's draft", async () => {
    caller({ isAdmin: true, apiKeyId: "key-1" });

    const res = await DELETE(
      createMockRequest("/api/procurement/requests/pr-1", {
        method: "DELETE",
      }),
      params,
    );

    expect(res.status).toBe(403);
    expect(mockPrisma.purchaseRequest.deleteMany).not.toHaveBeenCalled();
  });

  it("still lets an admin session delete another user's draft", async () => {
    caller({ isAdmin: true });
    mockPrisma.purchaseRequest.deleteMany.mockResolvedValue({ count: 1 });

    const res = await DELETE(
      createMockRequest("/api/procurement/requests/pr-1", {
        method: "DELETE",
      }),
      params,
    );

    expect(res.status).toBe(200);
    expect(mockPrisma.purchaseRequest.deleteMany).toHaveBeenCalled();
  });
});

describe("POST /api/user/addUser user limit", () => {
  beforeEach(() => {
    vi.mocked(getEffectiveEntitlements).mockResolvedValue({
      features: [],
      maxAssets: null,
      maxUsers: 3,
    });
  });

  afterEach(() => {
    vi.mocked(getEffectiveEntitlements).mockResolvedValue({
      features: [],
      maxAssets: null,
      maxUsers: null,
    });
    vi.unstubAllEnvs();
  });

  it("answers 403 limit_reached and creates nothing when the organization is full", async () => {
    stubCloudMode();
    caller({ isAdmin: true });
    mockPrisma.user.count.mockResolvedValue(3);

    const { status, body } = await parseResponse<Record<string, unknown>>(
      await newUser({}),
    );

    expect(status).toBe(403);
    expect(body).toMatchObject({
      code: "limit_reached",
      resource: "users",
      max: 3,
    });
    expect(String(body.error)).not.toMatch(/plan|upgrade/i);
    expect(mockPrisma.user.create).not.toHaveBeenCalled();
  });

  it("creates the user while a seat is free", async () => {
    stubCloudMode();
    caller({ isAdmin: true });
    mockPrisma.user.count.mockResolvedValue(2);

    const { status } = await parseResponse(await newUser({}));

    expect(status).toBe(201);
    expect(mockPrisma.$executeRaw).toHaveBeenCalled();
  });
});
