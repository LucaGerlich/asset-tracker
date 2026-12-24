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
  AUDIT_ACTIONS: { CREATE: "CREATE" },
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
  hashPassword: vi.fn(async (password: string) => `hash:${password}`),
}));
vi.mock("@/lib/email-ownership", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/email-ownership")>()),
  assertEmailAssignable: vi.fn(async (email: string) => email),
}));
vi.mock("@/lib/organization-context", () => ({
  getOrganizationContext: vi.fn().mockResolvedValue({
    organization: { id: "org-1", name: "Org" },
  }),
}));
vi.mock("@/lib/tenant-limits", () => ({
  assertCapacity: vi.fn().mockResolvedValue(undefined),
}));

import { POST } from "@/app/api/user/addUser/route";
import prisma from "@/lib/prisma";
import { requirePermission } from "@/lib/api-auth";
import { sendSetPasswordLink } from "@/lib/magic-link";

const mockPrisma = vi.mocked(prisma, true);

/** What the create form sends. */
const form = {
  firstname: "Ina",
  lastname: "Invitee",
  username: "ina.invitee",
  email: "ina@example.com",
  password: "",
  lan: "",
  isadmin: false,
  canrequest: true,
};

const create = async (body: Record<string, unknown>) =>
  parseResponse<Record<string, unknown>>(
    await POST(
      createMockRequest("/api/user/addUser", { method: "POST", body }),
    ),
  );

const createdData = () => mockPrisma.user.create.mock.calls[0][0].data;

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requirePermission).mockResolvedValue({
    id: "admin-1",
    organizationId: "org-1",
    isAdmin: true,
    apiKeyId: "key-1",
  } as never);
  mockPrisma.user.create.mockResolvedValue({
    userid: "new-user",
    firstname: "Ina",
    lastname: "Invitee",
  } as never);
});

describe("POST /api/user/addUser", () => {
  it.each([undefined, null, ""])(
    "requires an email address (%s)",
    async (email) => {
      const { status, body } = await create({
        ...form,
        email,
        password: "a-long-enough-password",
        passwordMode: "manual",
      });

      expect(status).toBe(400);
      expect(body.error).toBe("An email address is required");
      expect(mockPrisma.user.create).not.toHaveBeenCalled();
    },
  );

  it("names every field that is missing", async () => {
    const { status, body } = await create({
      ...form,
      username: "",
      email: "",
      password: "short",
      passwordMode: "manual",
    });

    expect(status).toBe(400);
    expect(body.error).toBe(
      "Username is required. An email address is required. Password must be at least 12 characters",
    );
  });

  it("sends an invited user the set-password link, without an invitation", async () => {
    const { status, body } = await create({
      ...form,
      password: undefined,
      passwordMode: "invite",
    });

    expect(status).toBe(201);
    expect(body.magicLinkSent).toBe(true);
    expect(sendSetPasswordLink).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: "new-user",
        email: "ina@example.com",
      }),
    );
    expect(mockPrisma.teamInvitation.create).not.toHaveBeenCalled();
    expect(createdData().password).toBeNull();
    expect(createdData().lan).toBeNull();
  });

  it("lets a new user request items unless told otherwise", async () => {
    const { canrequest: _canrequest, ...rest } = form;

    await create({ ...rest, password: undefined, passwordMode: "invite" });

    expect(createdData().canrequest).toBe(true);
  });

  it("stores the generated password the form showed", async () => {
    const { body } = await create({
      ...form,
      password: "shown-to-the-admin-1234",
      passwordMode: "generate",
    });

    expect(createdData().password).toBe("hash:shown-to-the-admin-1234");
    expect(body).not.toHaveProperty("generatedPassword");
  });

  it("generates a password when the request has none", async () => {
    const { body } = await create({
      ...form,
      password: undefined,
      passwordMode: "generate",
    });

    expect(createdData().password).toBe(`hash:${body.generatedPassword}`);
  });
});
