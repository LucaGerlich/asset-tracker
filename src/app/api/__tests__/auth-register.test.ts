import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  createMockRequest,
  parseResponse,
} from "../../../../tests/setup/test-helpers";

// Mock all dependencies before imports
vi.mock("@/lib/prisma");

vi.mock("@/lib/api-auth", () => ({
  requireNotDemoMode: vi.fn().mockReturnValue(null),
}));

vi.mock("@/lib/rate-limit", () => ({
  getClientIP: vi.fn().mockReturnValue("127.0.0.1"),
  checkRateLimit: vi.fn().mockResolvedValue({ success: true }),
  createRateLimitResponse: vi.fn(),
}));

vi.mock("@/lib/logger");

vi.mock("@/lib/control-plane/events", () => ({ notifyOrgCreated: vi.fn() }));

vi.mock("@/lib/org-defaults", () => ({
  seedOrgDefaults: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/lib/auth-utils", () => ({
  hashPassword: vi.fn().mockResolvedValue("hashed_password"),
}));

import { POST } from "@/app/api/auth/register/route";
import prisma from "@/lib/prisma";
import { checkRateLimit, createRateLimitResponse } from "@/lib/rate-limit";
import { seedOrgDefaults } from "@/lib/org-defaults";
import { notifyOrgCreated } from "@/lib/control-plane/events";
import {
  TEST_NEW_ORG_ENTITLEMENTS,
  stubCloudMode,
} from "../../../../tests/setup/cloud-mode";

const mockPrisma = vi.mocked(prisma, true);
const mockCheckRateLimit = vi.mocked(checkRateLimit);

beforeEach(() => {
  vi.clearAllMocks();
  process.env.ALLOW_PUBLIC_SIGNUP = "true";
  mockCheckRateLimit.mockResolvedValue({ success: true } as any);
});

afterEach(() => {
  delete process.env.ALLOW_PUBLIC_SIGNUP;
});

describe("POST /api/auth/register", () => {
  const validBody = {
    firstname: "Test",
    lastname: "User",
    email: "test@example.com",
    organization: "Test Corp",
    username: "testuser",
    password: "SecurePass123!",
  };

  it("rejects a username containing @ so it cannot shadow an email", async () => {
    const req = createMockRequest("/api/auth/register", {
      method: "POST",
      body: { ...validBody, username: "victim@example.com" },
    });
    const res = await POST(req);

    expect(res.status).toBe(400);
    expect(mockPrisma.user.findFirst).not.toHaveBeenCalled();
  });

  it("returns 404 and skips rate limiting when public signup is closed", async () => {
    delete process.env.ALLOW_PUBLIC_SIGNUP;

    const req = createMockRequest("/api/auth/register", {
      method: "POST",
      body: validBody,
    });
    const res = await POST(req);
    const { status, body } = await parseResponse<any>(res);
    expect(status).toBe(404);
    expect(body.error).toBe("Not found");
    expect(mockCheckRateLimit).not.toHaveBeenCalled();
    expect(mockPrisma.user.findFirst).not.toHaveBeenCalled();
    expect(mockPrisma.organization.create).not.toHaveBeenCalled();
  });

  it("stays closed for any value other than the string true", async () => {
    process.env.ALLOW_PUBLIC_SIGNUP = "1";

    const req = createMockRequest("/api/auth/register", {
      method: "POST",
      body: validBody,
    });
    const res = await POST(req);
    expect(res.status).toBe(404);
    expect(mockCheckRateLimit).not.toHaveBeenCalled();
  });

  it("returns 403 when the super-admin switched self-registration off", async () => {
    mockPrisma.system_settings.findUnique.mockResolvedValue({
      settingValue: "false",
    } as any);

    const res = await POST(
      createMockRequest("/api/auth/register", {
        method: "POST",
        body: validBody,
      }),
    );
    const { status, body } = await parseResponse<any>(res);
    expect(status).toBe(403);
    expect(body.message).toContain("disabled");
    expect(mockPrisma.user.findFirst).not.toHaveBeenCalled();
    expect(mockPrisma.organization.create).not.toHaveBeenCalled();
  });

  it("stays open when the self-registration setting is missing", async () => {
    mockPrisma.system_settings.findUnique.mockResolvedValue(null);
    mockPrisma.user.findFirst.mockResolvedValue(null);
    mockPrisma.organization.create.mockResolvedValue({ id: "o" } as any);
    mockPrisma.user.create.mockResolvedValue({ userid: "u" } as any);

    const res = await POST(
      createMockRequest("/api/auth/register", {
        method: "POST",
        body: validBody,
      }),
    );
    expect(res.status).toBe(201);
  });

  it("returns 201 on successful registration", async () => {
    mockPrisma.user.findFirst.mockResolvedValue(null);
    mockPrisma.organization.create.mockResolvedValue({
      id: "new-org-id",
    } as any);
    mockPrisma.user.create.mockResolvedValue({ userid: "new-user-id" } as any);

    const req = createMockRequest("/api/auth/register", {
      method: "POST",
      body: validBody,
    });
    const res = await POST(req);
    const { status, body } = await parseResponse<any>(res);
    expect(status).toBe(201);
    expect(body.message).toContain("successful");
  });

  it("returns 409 for duplicate username", async () => {
    mockPrisma.user.findFirst.mockResolvedValue({
      userid: "existing",
      username: "testuser",
    } as any);

    const req = createMockRequest("/api/auth/register", {
      method: "POST",
      body: validBody,
    });
    const res = await POST(req);
    const { status, body } = await parseResponse<any>(res);
    expect(status).toBe(409);
    expect(body.message).toContain("already taken");
  });

  it("returns 400 for missing required fields", async () => {
    const req = createMockRequest("/api/auth/register", {
      method: "POST",
      body: { email: "test@example.com" },
    });
    const res = await POST(req);
    const { status } = await parseResponse(res);
    expect(status).toBe(400);
  });

  it("returns 400 for invalid email", async () => {
    const req = createMockRequest("/api/auth/register", {
      method: "POST",
      body: { ...validBody, email: "not-an-email" },
    });
    const res = await POST(req);
    const { status } = await parseResponse(res);
    expect(status).toBe(400);
  });

  it("returns 400 for password too short", async () => {
    const req = createMockRequest("/api/auth/register", {
      method: "POST",
      body: { ...validBody, password: "short" },
    });
    const res = await POST(req);
    const { status } = await parseResponse(res);
    expect(status).toBe(400);
  });

  it("returns rate limit response when rate limited", async () => {
    mockCheckRateLimit.mockResolvedValue({
      success: false,
      retryAfter: 3600,
    } as any);

    vi.mocked(createRateLimitResponse).mockReturnValue(
      new Response(JSON.stringify({ error: "Rate limited" }), { status: 429 }),
    );

    const req = createMockRequest("/api/auth/register", {
      method: "POST",
      body: validBody,
    });
    const res = await POST(req);
    expect(res.status).toBe(429);
  });

  describe("trial rule per deployment mode", () => {
    beforeEach(() => {
      mockPrisma.user.findFirst.mockResolvedValue(null);
      mockPrisma.organization.create.mockResolvedValue({
        id: "new-org-id",
      } as never);
      mockPrisma.user.create.mockResolvedValue({
        userid: "new-user-id",
      } as never);
      // Cloud mode keeps sign-up closed unless the switch is explicitly on.
      mockPrisma.system_settings.findUnique.mockResolvedValue({
        settingValue: "true",
      } as never);
    });

    afterEach(() => {
      vi.unstubAllEnvs();
    });

    async function register() {
      await POST(
        createMockRequest("/api/auth/register", {
          method: "POST",
          body: validBody,
        }),
      );
      return mockPrisma.organization.create.mock.calls[0][0].data;
    }

    it("starts the professional trial and records its entitlements in cloud mode with legacy billing", async () => {
      stubCloudMode();
      vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_x");

      const data = await register();

      expect(data).toMatchObject({
        plan: "professional",
        maxAssets: 5000,
        maxUsers: 25,
        entitlements: {
          features: [
            "api_keys",
            "procurement",
            "advanced_reports",
            "tco_dashboard",
            "custom_fields",
            "workflow_automation",
          ],
          maxAssets: 5000,
          maxUsers: 25,
        },
      });
      expect(data.trialEndsAt).toBeInstanceOf(Date);
    });

    it("writes no trial fields in cloud mode without legacy billing", async () => {
      stubCloudMode();
      vi.stubEnv("STRIPE_SECRET_KEY", "");

      const data = await register();

      expect(data.entitlements).toEqual(TEST_NEW_ORG_ENTITLEMENTS);
      for (const column of ["plan", "trialEndsAt", "maxAssets", "maxUsers"]) {
        expect(data).not.toHaveProperty(column);
      }
    });

    it("derives unlimited columns from the self-hosted policy outside cloud mode", async () => {
      vi.stubEnv("CONTROL_PLANE_SECRET", "");
      vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_x");

      expect(await register()).toEqual({
        name: expect.any(String),
        slug: expect.any(String),
        maxAssets: -1,
        maxUsers: -1,
      });
    });

    it("ignores the deprecated SELF_HOSTED variable", async () => {
      stubCloudMode();
      vi.stubEnv("SELF_HOSTED", "true");
      vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_x");

      expect(await register()).toMatchObject({ plan: "professional" });
    });
  });
});

describe("organization creation", () => {
  const validBody = {
    firstname: "Test",
    lastname: "User",
    email: "test@example.com",
    organization: "Test Corp",
    username: "testuser",
    password: "SecurePass123!",
  };
  const createdOrg = {
    id: "new-org-id",
    name: "Test Corp",
    slug: "test-corp-abc123",
    createdAt: new Date("2026-10-12T08:00:00.000Z"),
  };

  function register() {
    return POST(
      createMockRequest("/api/auth/register", {
        method: "POST",
        body: validBody,
      }),
    );
  }

  beforeEach(() => {
    mockPrisma.user.findFirst.mockResolvedValue(null);
    mockPrisma.organization.create.mockResolvedValue(createdOrg as never);
    mockPrisma.user.create.mockResolvedValue({
      userid: "new-user-id",
    } as never);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("writes organization, admin, account and defaults inside one transaction", async () => {
    const tx = {
      organization: { create: vi.fn().mockResolvedValue(createdOrg) },
      user: { create: vi.fn().mockResolvedValue({ userid: "new-user-id" }) },
      accounts: { create: vi.fn().mockResolvedValue({}) },
    };
    mockPrisma.$transaction.mockImplementationOnce((async (
      callback: (client: unknown) => unknown,
    ) => callback(tx)) as never);

    const res = await register();

    expect(res.status).toBe(201);
    expect(tx.user.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          organizationId: "new-org-id",
          isadmin: true,
          username: "testuser",
        }),
      }),
    );
    expect(tx.accounts.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: "new-user-id",
        providerId: "credential",
      }),
    });
    expect(seedOrgDefaults).toHaveBeenCalledWith("new-org-id", tx);
    expect(mockPrisma.organization.create).not.toHaveBeenCalled();
  });

  it("answers 500 and announces nothing when a write inside the transaction fails", async () => {
    const tx = {
      organization: { create: vi.fn().mockResolvedValue(createdOrg) },
      user: { create: vi.fn().mockResolvedValue({ userid: "new-user-id" }) },
      accounts: {
        create: vi.fn().mockRejectedValue(new Error("connection lost")),
      },
    };
    mockPrisma.$transaction.mockImplementationOnce((async (
      callback: (client: unknown) => unknown,
    ) => callback(tx)) as never);

    const res = await register();

    expect(res.status).toBe(500);
    expect(notifyOrgCreated).not.toHaveBeenCalled();
  });

  it("announces the organization once after the transaction", async () => {
    const res = await register();

    expect(res.status).toBe(201);
    expect(notifyOrgCreated).toHaveBeenCalledTimes(1);
    expect(notifyOrgCreated).toHaveBeenCalledWith(createdOrg);
  });

  it("does not announce a duplicate username", async () => {
    mockPrisma.user.findFirst.mockResolvedValue({
      userid: "existing",
      username: "testuser",
    } as never);

    const res = await register();

    expect(res.status).toBe(409);
    expect(notifyOrgCreated).not.toHaveBeenCalled();
  });

  describe("self-registration switch", () => {
    function setSwitch(value: string | null) {
      mockPrisma.system_settings.findUnique.mockResolvedValue(
        value === null ? null : ({ settingValue: value } as never),
      );
    }

    it("is open without a stored value outside cloud mode", async () => {
      setSwitch(null);
      expect((await register()).status).toBe(201);
    });

    it("is closed by an explicit false outside cloud mode", async () => {
      setSwitch("false");
      expect((await register()).status).toBe(403);
    });

    it("is closed without a stored value in cloud mode", async () => {
      stubCloudMode();
      setSwitch(null);

      const res = await register();

      expect(res.status).toBe(403);
      expect(mockPrisma.organization.create).not.toHaveBeenCalled();
    });

    it("is closed by false in cloud mode", async () => {
      stubCloudMode();
      setSwitch("false");
      expect((await register()).status).toBe(403);
    });

    it("opens in cloud mode only when the switch is explicitly true", async () => {
      stubCloudMode();
      setSwitch("true");
      expect((await register()).status).toBe(201);
    });
  });
});
