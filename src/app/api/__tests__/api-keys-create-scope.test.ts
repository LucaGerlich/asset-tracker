import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  createMockRequest,
  parseResponse,
} from "../../../../tests/setup/test-helpers";

vi.mock("@/lib/prisma");
vi.mock("@/lib/api-auth");
vi.mock("@/lib/logger");
vi.mock("@/lib/api-keys", () => ({
  generateApiKey: vi
    .fn()
    .mockResolvedValue({ key: "at_secret", prefix: "at_secret", hash: "h" }),
}));
vi.mock("@/lib/rbac", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/rbac")>();
  return { ...actual, getUserPermissions: vi.fn() };
});

import { POST } from "@/app/api/admin/api-keys/route";
import prisma from "@/lib/prisma";
import { getUserPermissions } from "@/lib/rbac";

const mockPrisma = vi.mocked(prisma, true);
const mockGetUserPermissions = vi.mocked(getUserPermissions);

function createKey(scopes: string[]) {
  return POST(
    createMockRequest("/api/admin/api-keys", {
      method: "POST",
      body: { name: "CI key", scopes },
    }),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mockPrisma.apiKey.create.mockResolvedValue({
    id: "key-1",
    name: "CI key",
    keyPrefix: "at_secret",
    scopes: ["asset:view"],
    expiresAt: null,
    createdAt: new Date(),
  } as never);
});

describe("POST /api/admin/api-keys scope check", () => {
  it("creates a key whose scopes the creator holds", async () => {
    mockGetUserPermissions.mockResolvedValue(
      new Set(["asset:view", "asset:edit"]) as never,
    );

    const { status } = await parseResponse(await createKey(["asset:view"]));

    expect(status).toBe(201);
    expect(mockPrisma.apiKey.create).toHaveBeenCalled();
  });

  it("returns 400 when a scope is not among the creator's permissions", async () => {
    mockGetUserPermissions.mockResolvedValue(new Set(["asset:view"]) as never);

    const { status, body } = await parseResponse(
      await createKey(["asset:view", "asset:edit"]),
    );

    expect(status).toBe(400);
    expect(JSON.stringify(body)).toContain("asset:edit");
    expect(mockPrisma.apiKey.create).not.toHaveBeenCalled();
  });
});

describe("POST /api/admin/api-keys with a permission that no longer exists", () => {
  it("creates the key without it", async () => {
    mockGetUserPermissions.mockResolvedValue(new Set(["asset:view"]) as never);

    const { status } = await parseResponse(
      await createKey(["asset:view", "settings:edit"]),
    );

    expect(status).toBe(201);
    expect(mockPrisma.apiKey.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ scopes: ["asset:view"] }),
      }),
    );
  });
});
