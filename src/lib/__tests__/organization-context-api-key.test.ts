import { describe, it, expect, vi, beforeEach } from "vitest";

const db = vi.hoisted(() => ({
  user: { findUnique: vi.fn() },
}));

vi.mock("@/lib/prisma", () => ({ default: db }));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: vi.fn() } } }));
vi.mock("next/headers", () => ({
  headers: vi.fn().mockResolvedValue(new Headers()),
}));
vi.mock("@/lib/api-auth", () => ({ getAuthUser: vi.fn() }));
vi.mock("@/lib/rbac", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/rbac")>()),
  getUserPermissions: vi.fn(),
}));

import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { getAuthUser } from "@/lib/api-auth";
import { getUserPermissions } from "@/lib/rbac";
import { getOrganizationContext } from "@/lib/organization-context";

const mockHeaders = vi.mocked(headers);
const mockGetSession = vi.mocked(auth.api.getSession);
const mockGetAuthUser = vi.mocked(getAuthUser);
const mockOwnerPermissions = vi.mocked(getUserPermissions);

function dbUser(overrides: Record<string, unknown> = {}) {
  return {
    userid: "user-1",
    isadmin: true,
    isActive: true,
    departmentId: null,
    organization: { id: "org-1", name: "Org", slug: "org", settings: null },
    roles: [],
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockHeaders.mockResolvedValue(new Headers() as never);
  mockGetSession.mockResolvedValue(null as never);
  db.user.findUnique.mockResolvedValue(dbUser());
});

describe("getOrganizationContext for an API key", () => {
  const asKey = (scopes: string[]) =>
    mockGetAuthUser.mockResolvedValue({
      id: "user-1",
      apiKeyId: "key-1",
      apiKeyScopes: scopes,
      orgStatus: "active",
    });

  it("is never an admin and holds exactly the scoped permissions of an admin owner", async () => {
    asKey(["asset:view"]);
    mockOwnerPermissions.mockResolvedValue(
      new Set(["asset:view", "asset:edit", "user:view"]) as never,
    );

    const ctx = await getOrganizationContext();

    expect(ctx?.isAdmin).toBe(false);
    expect([...(ctx?.permissions ?? [])]).toEqual(["asset:view"]);
    expect(ctx?.organization?.id).toBe("org-1");
    expect(ctx?.userId).toBe("user-1");
    expect(ctx?.sessionStartedAt).toBeNull();
  });

  it("has no permissions the owner no longer holds", async () => {
    asKey(["asset:view"]);
    mockOwnerPermissions.mockResolvedValue(new Set() as never);

    const ctx = await getOrganizationContext();

    expect(ctx?.isAdmin).toBe(false);
    expect(ctx?.permissions.size).toBe(0);
  });
});

describe("getOrganizationContext for an API key sent with a session cookie", () => {
  beforeEach(() => {
    mockHeaders.mockResolvedValue(
      new Headers({ authorization: "Bearer at_key" }) as never,
    );
    mockGetSession.mockResolvedValue({ user: { id: "user-2" } } as never);
  });

  it("is the key owner's context, like getAuthUser", async () => {
    mockGetAuthUser.mockResolvedValue({
      id: "user-1",
      apiKeyId: "key-1",
      apiKeyScopes: ["asset:view"],
      orgStatus: "active",
    });
    mockOwnerPermissions.mockResolvedValue(new Set(["asset:view"]) as never);

    const ctx = await getOrganizationContext();

    expect(ctx?.userId).toBe("user-1");
    expect(ctx?.isAdmin).toBe(false);
    expect(ctx?.sessionStartedAt).toBeNull();
    expect(db.user.findUnique).toHaveBeenCalledTimes(1);
    expect(db.user.findUnique.mock.calls[0][0].where).toEqual({
      userid: "user-1",
    });
  });

  it("never falls back to the session when the key is refused", async () => {
    mockGetAuthUser.mockRejectedValue(new Error("Unauthorized"));

    await expect(getOrganizationContext()).resolves.toBeNull();
    expect(db.user.findUnique).not.toHaveBeenCalled();
  });
});

describe("getOrganizationContext for a session", () => {
  it("keeps admin and the full permission set", async () => {
    mockGetSession.mockResolvedValue({ user: { id: "user-1" } } as never);

    const ctx = await getOrganizationContext();

    expect(ctx?.isAdmin).toBe(true);
    expect(ctx?.permissions.has("asset:edit")).toBe(true);
    expect(mockGetAuthUser).not.toHaveBeenCalled();
    expect(mockOwnerPermissions).not.toHaveBeenCalled();
  });

  it("carries the start time of the session in milliseconds", async () => {
    const createdAt = new Date("2026-12-05T10:00:00Z");
    mockGetSession.mockResolvedValue({
      user: { id: "user-1" },
      session: { createdAt },
    } as never);

    const ctx = await getOrganizationContext();

    expect(ctx?.sessionStartedAt).toBe(createdAt.getTime());
  });

  it("has no session start when the session carries none", async () => {
    mockGetSession.mockResolvedValue({ user: { id: "user-1" } } as never);

    const ctx = await getOrganizationContext();

    expect(ctx?.sessionStartedAt).toBeNull();
  });
});

describe("getOrganizationContext for an inactive user", () => {
  it("returns null for a session", async () => {
    mockGetSession.mockResolvedValue({ user: { id: "user-1" } } as never);
    db.user.findUnique.mockResolvedValue(dbUser({ isActive: false }));

    await expect(getOrganizationContext()).resolves.toBeNull();
  });

  it("returns null for an API key", async () => {
    mockGetAuthUser.mockResolvedValue({
      id: "user-1",
      apiKeyId: "key-1",
      apiKeyScopes: ["asset:view"],
      orgStatus: "active",
    });
    db.user.findUnique.mockResolvedValue(dbUser({ isActive: false }));

    await expect(getOrganizationContext()).resolves.toBeNull();
    expect(mockOwnerPermissions).not.toHaveBeenCalled();
  });
});
