import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  createMockRequest,
  parseResponse,
} from "../../../../tests/setup/test-helpers";

// Mock all dependencies before imports
vi.mock("@/lib/prisma");

vi.mock("@/lib/logger");

vi.mock("@/lib/control-plane/events", () => ({ notifyOrgCreated: vi.fn() }));

vi.mock("@/lib/org-defaults", () => ({
  seedOrgDefaults: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/lib/auth-utils", () => ({
  hashPassword: vi.fn().mockResolvedValue("hashed_password"),
}));

import { POST } from "@/app/api/setup/route";
import { GET } from "@/app/api/setup/status/route";
import prisma from "@/lib/prisma";
import { notifyOrgCreated } from "@/lib/control-plane/events";
import { seedOrgDefaults } from "@/lib/org-defaults";
import {
  TEST_NEW_ORG_ENTITLEMENTS,
  stubCloudMode,
} from "../../../../tests/setup/cloud-mode";

const mockPrisma = vi.mocked(prisma, true);

beforeEach(() => {
  vi.clearAllMocks();
});

describe("GET /api/setup/status", () => {
  it("returns needsSetup true when no users exist", async () => {
    mockPrisma.user.count.mockResolvedValue(0);

    const res = await GET();
    const { status, body } = await parseResponse<any>(res);
    expect(status).toBe(200);
    expect(body.needsSetup).toBe(true);
  });

  it("returns needsSetup false when users exist", async () => {
    mockPrisma.user.count.mockResolvedValue(1);

    const res = await GET();
    const { status, body } = await parseResponse<any>(res);
    expect(status).toBe(200);
    expect(body.needsSetup).toBe(false);
  });

  it("returns needsSetup true on database error", async () => {
    mockPrisma.user.count.mockRejectedValue(new Error("DB error"));

    const res = await GET();
    const { status, body } = await parseResponse<any>(res);
    expect(status).toBe(500);
    // On DB failure the route assumes setup is needed rather than redirecting to login.
    expect(body.needsSetup).toBe(true);
  });
});

describe("POST /api/setup", () => {
  const validBody = {
    firstname: "Admin",
    lastname: "User",
    email: "admin@example.com",
    organization: "My Company",
    username: "admin",
    password: "SecurePass123!@",
  };

  it("returns 201 on successful setup", async () => {
    mockPrisma.user.count.mockResolvedValue(0);
    mockPrisma.organization.create.mockResolvedValue({
      id: "org-id",
    } as any);
    mockPrisma.user.create.mockResolvedValue({
      userid: "user-id",
      username: "admin",
    } as any);
    mockPrisma.accounts.create.mockResolvedValue({} as any);

    const req = createMockRequest("/api/setup", {
      method: "POST",
      body: validBody,
    });
    const res = await POST(req);
    const { status, body } = await parseResponse<any>(res);
    expect(status).toBe(201);
    expect(body.message).toContain("Setup complete");
  });

  it("returns 403 when users already exist", async () => {
    mockPrisma.user.count.mockResolvedValue(1);

    const req = createMockRequest("/api/setup", {
      method: "POST",
      body: validBody,
    });
    const res = await POST(req);
    const { status, body } = await parseResponse<any>(res);
    expect(status).toBe(403);
    expect(body.message).toContain("already been completed");
  });

  it("returns 400 for missing required fields", async () => {
    mockPrisma.user.count.mockResolvedValue(0);

    const req = createMockRequest("/api/setup", {
      method: "POST",
      body: { email: "admin@example.com" },
    });
    const res = await POST(req);
    const { status } = await parseResponse(res);
    expect(status).toBe(400);
  });

  it("returns 400 for invalid email", async () => {
    mockPrisma.user.count.mockResolvedValue(0);

    const req = createMockRequest("/api/setup", {
      method: "POST",
      body: { ...validBody, email: "not-an-email" },
    });
    const res = await POST(req);
    const { status } = await parseResponse(res);
    expect(status).toBe(400);
  });

  it("returns 400 for password too short", async () => {
    mockPrisma.user.count.mockResolvedValue(0);

    const req = createMockRequest("/api/setup", {
      method: "POST",
      body: { ...validBody, password: "short" },
    });
    const res = await POST(req);
    const { status } = await parseResponse(res);
    expect(status).toBe(400);
  });

  it("returns 400 for username too short", async () => {
    mockPrisma.user.count.mockResolvedValue(0);

    const req = createMockRequest("/api/setup", {
      method: "POST",
      body: { ...validBody, username: "ab" },
    });
    const res = await POST(req);
    const { status } = await parseResponse(res);
    expect(status).toBe(400);
  });

  it("creates user with isadmin true", async () => {
    mockPrisma.user.count.mockResolvedValue(0);
    mockPrisma.organization.create.mockResolvedValue({
      id: "org-id",
    } as any);
    mockPrisma.user.create.mockResolvedValue({
      userid: "user-id",
      username: "admin",
    } as any);
    mockPrisma.accounts.create.mockResolvedValue({} as any);

    const req = createMockRequest("/api/setup", {
      method: "POST",
      body: validBody,
    });
    await POST(req);

    expect(mockPrisma.user.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          isadmin: true,
          canrequest: true,
          username: "admin",
        }),
      }),
    );
  });

  it("creates BetterAuth credential account", async () => {
    mockPrisma.user.count.mockResolvedValue(0);
    mockPrisma.organization.create.mockResolvedValue({
      id: "org-id",
    } as any);
    mockPrisma.user.create.mockResolvedValue({
      userid: "user-id",
      username: "admin",
    } as any);
    mockPrisma.accounts.create.mockResolvedValue({} as any);

    const req = createMockRequest("/api/setup", {
      method: "POST",
      body: validBody,
    });
    await POST(req);

    expect(mockPrisma.accounts.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          userId: "user-id",
          providerId: "credential",
          accountId: "user-id",
          password: "hashed_password",
        }),
      }),
    );
  });
});

describe("POST /api/setup: organization creation", () => {
  const validBody = {
    firstname: "Admin",
    lastname: "User",
    email: "admin@example.com",
    organization: "My Company",
    username: "admin",
    password: "SecurePass123!@",
  };
  const createdOrg = {
    id: "org-id",
    name: "My Company",
    slug: "my-company-abc123",
    createdAt: new Date("2026-10-12T08:00:00.000Z"),
  };

  function setup() {
    return POST(
      createMockRequest("/api/setup", { method: "POST", body: validBody }),
    );
  }

  async function setupOrgData(): Promise<Record<string, unknown>> {
    await setup();
    return mockPrisma.organization.create.mock.calls[0][0].data as Record<
      string,
      unknown
    >;
  }

  beforeEach(() => {
    mockPrisma.user.count.mockResolvedValue(0);
    mockPrisma.organization.create.mockResolvedValue(createdOrg as never);
    mockPrisma.user.create.mockResolvedValue({
      userid: "user-id",
      username: "admin",
    } as never);
    mockPrisma.accounts.create.mockResolvedValue({} as never);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("stores no entitlements outside cloud mode", async () => {
    expect(await setupOrgData()).not.toHaveProperty("entitlements");
  });

  it("stores NEW_ORG_ENTITLEMENTS in cloud mode", async () => {
    stubCloudMode();

    expect((await setupOrgData()).entitlements).toEqual(
      TEST_NEW_ORG_ENTITLEMENTS,
    );
  });

  it("announces the organization after the transaction", async () => {
    const res = await setup();

    expect(res.status).toBe(201);
    expect(notifyOrgCreated).toHaveBeenCalledWith(createdOrg);
  });

  it("seeds the default lists in the setup transaction", async () => {
    const tx = {
      user: {
        count: mockPrisma.user.count,
        create: mockPrisma.user.create,
      },
      organization: mockPrisma.organization,
      accounts: mockPrisma.accounts,
      $executeRaw: vi.fn(),
      $queryRaw: vi.fn(),
    };
    mockPrisma.$transaction.mockImplementationOnce((async (
      run: (client: unknown) => unknown,
    ) => run(tx)) as never);

    const res = await setup();

    expect(res.status).toBe(201);
    expect(seedOrgDefaults).toHaveBeenCalledWith("org-id", tx);
  });

  it("seeds nothing when setup was already completed", async () => {
    mockPrisma.user.count.mockResolvedValue(1);

    await setup();

    expect(seedOrgDefaults).not.toHaveBeenCalled();
  });

  it("announces nothing when setup was already completed", async () => {
    mockPrisma.user.count.mockResolvedValue(1);

    const res = await setup();

    expect(res.status).toBe(403);
    expect(notifyOrgCreated).not.toHaveBeenCalled();
  });
});
