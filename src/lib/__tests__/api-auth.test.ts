import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("@/lib/prisma");

vi.mock("next/headers", () => ({
  headers: vi.fn().mockResolvedValue(new Headers()),
}));

vi.mock("@/lib/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

vi.mock("@/lib/org-suspension", () => ({
  resolveOrgStatus: vi.fn().mockReturnValue("active"),
}));

vi.mock("@/lib/api-keys", () => ({
  validateApiKey: vi.fn(),
}));

vi.mock("@/lib/rbac", () => ({
  hasPermission: vi.fn(),
  hasAnyPermission: vi.fn(),
  getUserPermissions: vi.fn(),
}));

vi.mock("@/lib/super-admin", () => ({
  isSuperAdmin: vi.fn(),
}));

vi.mock("@/lib/logger");

import { headers } from "next/headers";
import {
  getAuthUser,
  requireApiAuth,
  requireApiAdmin,
  requireApiCanRequest,
  requireFeature,
  requireSuperAdmin,
  requirePermission,
  hasEffectivePermission,
  requireWritableOrg,
  rejectApiKey,
  isAdminActor,
  type AuthUser,
} from "@/lib/api-auth";
import prisma from "@/lib/prisma";
import { auth } from "@/lib/auth";
import { resolveOrgStatus } from "@/lib/org-suspension";
import { validateApiKey } from "@/lib/api-keys";
import { hasPermission, getUserPermissions } from "@/lib/rbac";
import { isSuperAdmin } from "@/lib/super-admin";
import {
  EntitlementError,
  ForbiddenError,
  UnauthorizedError,
} from "@/lib/errors";
import { getSelfHostedPolicy } from "@/lib/self-hosted-policy";
import type { Entitlements } from "@/lib/entitlements-shared";
import {
  stubCloudMode,
  TEST_NEW_ORG_ENTITLEMENTS,
} from "../../../tests/setup/cloud-mode";

const mockPrisma = vi.mocked(prisma, true);
const mockAuth = vi.mocked(auth, true);
const mockResolveOrgStatus = vi.mocked(resolveOrgStatus);
const mockHasPermission = vi.mocked(hasPermission);
const mockIsSuperAdmin = vi.mocked(isSuperAdmin);
const mockGetUserPermissions = vi.mocked(getUserPermissions);

const activeSession = { user: { id: "user-1" } };

const activeDbUser = {
  userid: "user-1",
  username: "jdoe",
  firstname: "Jane",
  lastname: "Doe",
  email: "jane@example.com",
  isadmin: false,
  canrequest: true,
  organizationId: "org-1",
  departmentId: null,
  isActive: true,
  organization: {
    isActive: true,
    suspendedAt: null,
    lockedAt: null,
    entitlements: null,
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  mockResolveOrgStatus.mockReturnValue("active");
  vi.mocked(headers).mockResolvedValue(new Headers());
  mockAuth.api.getSession.mockResolvedValue(activeSession as any);
  mockPrisma.user.findUnique.mockResolvedValue(activeDbUser as any);
});

describe("requireApiAuth", () => {
  it("throws Unauthorized when there is no session", async () => {
    mockAuth.api.getSession.mockResolvedValue(null as any);

    await expect(requireApiAuth()).rejects.toThrow("Unauthorized");
  });

  it("throws Unauthorized when the db user is not active", async () => {
    mockPrisma.user.findUnique.mockResolvedValue({
      ...activeDbUser,
      isActive: false,
    } as any);

    await expect(requireApiAuth()).rejects.toThrow("Unauthorized");
  });

  it("returns the authenticated user when session and db user are valid", async () => {
    const user = await requireApiAuth();

    expect(user.id).toBe("user-1");
    expect(user.organizationId).toBe("org-1");
    expect(user.orgStatus).toBe("active");
  });

  it("derives orgStatus from the org row loaded with the user", async () => {
    mockResolveOrgStatus.mockReturnValue("read_only");

    const user = await requireApiAuth();

    expect(mockResolveOrgStatus).toHaveBeenCalledWith(
      activeDbUser.organization,
    );
    expect(user.orgStatus).toBe("read_only");
  });

  it("requireApiAuth throws ForbiddenError org_locked for a locked org", async () => {
    mockResolveOrgStatus.mockReturnValue("locked_out");
    await expect(requireApiAuth()).rejects.toMatchObject({
      code: "org_locked",
    });
    await expect(requireApiAuth()).rejects.toBeInstanceOf(ForbiddenError);
    await expect(requireApiAuth()).rejects.toThrow(
      "Forbidden: Organization suspended",
    );
  });

  it("requireApiAuth does not issue a second org query", async () => {
    await requireApiAuth();
    expect(mockPrisma.organization.findUnique).not.toHaveBeenCalled();
  });

  it("getAuthUser throws UnauthorizedError without a session", async () => {
    mockAuth.api.getSession.mockResolvedValue(null as any);
    await expect(requireApiAuth()).rejects.toBeInstanceOf(UnauthorizedError);
  });
});

describe("requireWritableOrg", () => {
  it("rejects read_only and locked_out, allows active", async () => {
    const base = { id: "user-1", organizationId: "org-1" };
    await expect(
      requireWritableOrg({ ...base, orgStatus: "active" }),
    ).resolves.toBeUndefined();
    await expect(
      requireWritableOrg({ ...base, orgStatus: "read_only" }),
    ).rejects.toMatchObject({ code: "org_read_only" });
    await expect(
      requireWritableOrg({ ...base, orgStatus: "locked_out" }),
    ).rejects.toMatchObject({ code: "org_locked" });
  });

  it("keeps the historic read-only message", async () => {
    await expect(
      requireWritableOrg({ id: "user-1", orgStatus: "read_only" }),
    ).rejects.toThrow("Forbidden: Organization is in read-only mode");
  });
});

describe("requireApiCanRequest", () => {
  it("blocks a locked org", async () => {
    mockResolveOrgStatus.mockReturnValue("locked_out");
    await expect(requireApiCanRequest()).rejects.toMatchObject({
      code: "org_locked",
    });
  });

  it("throws request_permission when the user cannot request", async () => {
    mockPrisma.user.findUnique.mockResolvedValue({
      ...activeDbUser,
      canrequest: false,
    } as any);
    await expect(requireApiCanRequest()).rejects.toMatchObject({
      code: "request_permission",
    });
  });
});

describe("requirePermission", () => {
  it("throws Forbidden for a non-admin lacking the permission", async () => {
    mockHasPermission.mockResolvedValue(false);

    await expect(requirePermission("asset:view")).rejects.toThrow(
      "Forbidden: Insufficient permissions",
    );
    await expect(requirePermission("asset:view")).rejects.toMatchObject({
      code: "insufficient_permission",
    });
  });

  it("blocks a session user of a locked org", async () => {
    mockResolveOrgStatus.mockReturnValue("locked_out");

    await expect(requirePermission("asset:view")).rejects.toMatchObject({
      code: "org_locked",
    });
    expect(mockPrisma.organization.findUnique).not.toHaveBeenCalled();
  });

  it("blocks an API-key user of a locked org", async () => {
    // API-key path: validateApiKey returns a user whose org is locked.
    vi.mocked(validateApiKey).mockResolvedValue({
      id: "key-1",
      scopes: ["asset:view"],
      user: {
        ...activeDbUser,
        organization: {
          isActive: true,
          suspendedAt: null,
          lockedAt: new Date("2026-10-01T00:00:00Z"),
          entitlements: null,
        },
      },
    } as any);
    vi.mocked(headers).mockResolvedValue(
      new Headers({ authorization: "Bearer at_test_key" }),
    );
    mockResolveOrgStatus.mockReturnValue("locked_out");

    await expect(requirePermission("asset:view")).rejects.toMatchObject({
      code: "org_locked",
    });
    expect(mockResolveOrgStatus).toHaveBeenCalledWith(
      expect.objectContaining({ lockedAt: new Date("2026-10-01T00:00:00Z") }),
    );
  });

  it("throws api_key_scope when the API key lacks the scope", async () => {
    vi.mocked(validateApiKey).mockResolvedValue({
      id: "key-1",
      scopes: ["asset:view"],
      user: activeDbUser,
    } as any);
    vi.mocked(headers).mockResolvedValue(
      new Headers({ authorization: "Bearer at_test_key" }),
    );

    await expect(requirePermission("asset:delete")).rejects.toMatchObject({
      code: "api_key_scope",
    });
  });

  it("passes for an admin without checking RBAC permissions", async () => {
    mockPrisma.user.findUnique.mockResolvedValue({
      ...activeDbUser,
      isadmin: true,
    } as any);

    const user = await requirePermission("asset:view");

    expect(user.isAdmin).toBe(true);
    expect(mockHasPermission).not.toHaveBeenCalled();
  });

  it("passes for a non-admin who has the permission", async () => {
    mockHasPermission.mockResolvedValue(true);

    const user = await requirePermission("asset:view");

    expect(user.id).toBe("user-1");
  });
});

describe("requireApiAdmin", () => {
  it("throws Forbidden for a non-admin", async () => {
    await expect(requireApiAdmin()).rejects.toThrow(
      "Forbidden: Admin access required",
    );
    await expect(requireApiAdmin()).rejects.toMatchObject({
      code: "not_admin",
    });
  });

  it("returns the user for an admin", async () => {
    mockPrisma.user.findUnique.mockResolvedValue({
      ...activeDbUser,
      isadmin: true,
    } as any);

    const user = await requireApiAdmin();
    expect(user.isAdmin).toBe(true);
  });
});

describe("requireSuperAdmin", () => {
  beforeEach(() => {
    mockPrisma.user.findUnique.mockResolvedValue({
      ...activeDbUser,
      isadmin: true,
    } as any);
    mockIsSuperAdmin.mockResolvedValue(false);
  });

  it("throws ForbiddenError not_super_admin when isSuperAdmin denies", async () => {
    await expect(requireSuperAdmin()).rejects.toBeInstanceOf(ForbiddenError);
    await expect(requireSuperAdmin()).rejects.toMatchObject({
      code: "not_super_admin",
    });
    await expect(requireSuperAdmin()).rejects.toThrow(
      "Forbidden: Super-admin access required",
    );
  });

  it("asks isSuperAdmin about the authenticated user", async () => {
    await expect(requireSuperAdmin()).rejects.toThrow();

    expect(mockIsSuperAdmin).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "user-1",
        email: "jane@example.com",
      }),
    );
  });

  it("returns the user when isSuperAdmin allows", async () => {
    mockIsSuperAdmin.mockResolvedValue(true);

    const user = await requireSuperAdmin();

    expect(user.id).toBe("user-1");
    expect(user.isAdmin).toBe(true);
  });

  it("rejects a non-admin before consulting isSuperAdmin", async () => {
    mockPrisma.user.findUnique.mockResolvedValue(activeDbUser as any);
    mockIsSuperAdmin.mockResolvedValue(true);

    await expect(requireSuperAdmin()).rejects.toMatchObject({
      code: "not_admin",
    });
    expect(mockIsSuperAdmin).not.toHaveBeenCalled();
  });
});

describe("API key callers", () => {
  const asApiKey = (scopes: string[], dbUser = activeDbUser) => {
    vi.mocked(validateApiKey).mockResolvedValue({
      id: "key-1",
      scopes,
      user: dbUser,
    } as any);
    vi.mocked(headers).mockResolvedValue(
      new Headers({ authorization: "Bearer at_test_key" }),
    );
  };
  const adminUser = { ...activeDbUser, isadmin: true };

  it("is refused by the admin guard even when the owner is an admin", async () => {
    asApiKey(["asset:view"], adminUser);
    await expect(requireApiAdmin()).rejects.toMatchObject({
      code: "api_key_scope",
    });
  });

  it("is refused by the super-admin guard", async () => {
    asApiKey(["asset:view"], adminUser);
    mockIsSuperAdmin.mockResolvedValue(true);
    await expect(requireSuperAdmin()).rejects.toMatchObject({
      code: "api_key_scope",
    });
    expect(mockIsSuperAdmin).not.toHaveBeenCalled();
  });

  it("is refused by bare requireApiAuth", async () => {
    asApiKey(["asset:view"], adminUser);
    await expect(requireApiAuth()).rejects.toMatchObject({
      code: "api_key_scope",
    });
  });

  it("is refused by requireApiCanRequest", async () => {
    asApiKey(["asset:view"], adminUser);
    await expect(requireApiCanRequest()).rejects.toMatchObject({
      code: "api_key_scope",
    });
  });

  it("is refused by rejectApiKey and allowed through for sessions", async () => {
    expect(() => rejectApiKey({ apiKeyId: "key-1" } as any)).toThrow(
      ForbiddenError,
    );
    expect(() => rejectApiKey({ id: "user-1" } as any)).not.toThrow();
  });

  it("passes requirePermission for a scope the owner holds", async () => {
    asApiKey(["asset:view"], adminUser);
    mockGetUserPermissions.mockResolvedValue(new Set(["asset:view"]) as any);
    const user = await requirePermission("asset:view");
    expect(user.apiKeyId).toBe("key-1");
  });

  it("refuses requirePermission for a permission outside the scopes", async () => {
    asApiKey(["asset:view"], adminUser);
    mockGetUserPermissions.mockResolvedValue(
      new Set(["asset:view", "asset:edit"]) as any,
    );
    await expect(requirePermission("asset:edit")).rejects.toMatchObject({
      code: "api_key_scope",
    });
  });

  it("refuses requirePermission when the owner no longer holds the scope", async () => {
    asApiKey(["asset:view"]);
    mockGetUserPermissions.mockResolvedValue(new Set() as any);
    await expect(requirePermission("asset:view")).rejects.toMatchObject({
      code: "api_key_scope",
    });
  });

  it("accepts any one of several permissions that is both scoped and held", async () => {
    asApiKey(["asset:view"]);
    mockGetUserPermissions.mockResolvedValue(new Set(["asset:view"]) as any);
    await expect(
      requirePermission("asset:edit", "asset:view"),
    ).resolves.toMatchObject({ id: "user-1" });
  });
});

describe("session callers on the guards touched for API keys", () => {
  it("still pass requireApiAuth and requireApiCanRequest", async () => {
    await expect(requireApiAuth()).resolves.toMatchObject({ id: "user-1" });
    await expect(requireApiCanRequest()).resolves.toMatchObject({
      id: "user-1",
    });
    expect(mockGetUserPermissions).not.toHaveBeenCalled();
  });

  it("still lets an admin session through requireApiAdmin and requirePermission", async () => {
    mockPrisma.user.findUnique.mockResolvedValue({
      ...activeDbUser,
      isadmin: true,
    } as any);
    await expect(requireApiAdmin()).resolves.toMatchObject({ isAdmin: true });
    await expect(requirePermission("asset:edit")).resolves.toMatchObject({
      isAdmin: true,
    });
    expect(mockGetUserPermissions).not.toHaveBeenCalled();
  });

  it("still uses hasPermission for a non-admin session", async () => {
    mockHasPermission.mockResolvedValue(true);
    await requirePermission("asset:view");
    expect(mockHasPermission).toHaveBeenCalledWith("user-1", "asset:view");
    expect(mockGetUserPermissions).not.toHaveBeenCalled();
  });
});

describe("isAdminActor", () => {
  it("is true for an admin session", () => {
    expect(isAdminActor({ isAdmin: true } as any)).toBe(true);
  });

  it("is false for a non-admin session", () => {
    expect(isAdminActor({ isAdmin: false } as any)).toBe(false);
    expect(isAdminActor({} as any)).toBe(false);
  });

  it("is false for the API key of an admin", () => {
    expect(isAdminActor({ isAdmin: true, apiKeyId: "key-1" } as any)).toBe(
      false,
    );
  });
});

describe("hasEffectivePermission", () => {
  const sessionUser = (isAdmin: boolean) => ({
    id: "u1",
    isAdmin,
    orgStatus: "active" as const,
  });

  beforeEach(() => {
    vi.mocked(hasPermission).mockReset();
    vi.mocked(getUserPermissions).mockReset();
  });

  it("is true for a session administrator without a lookup", async () => {
    expect(
      await hasEffectivePermission(sessionUser(true), "license:edit"),
    ).toBe(true);
    expect(hasPermission).not.toHaveBeenCalled();
  });

  it("follows the role permission for a session user", async () => {
    vi.mocked(hasPermission).mockResolvedValueOnce(true);
    expect(
      await hasEffectivePermission(sessionUser(false), "license:edit"),
    ).toBe(true);
    vi.mocked(hasPermission).mockResolvedValueOnce(false);
    expect(
      await hasEffectivePermission(sessionUser(false), "license:edit"),
    ).toBe(false);
  });

  it("needs scope and owner permission for an API key", async () => {
    const key = (scopes: string[]) => ({
      ...sessionUser(true),
      apiKeyId: "k1",
      apiKeyScopes: scopes,
    });
    vi.mocked(getUserPermissions).mockResolvedValue(new Set(["license:edit"]));
    expect(
      await hasEffectivePermission(key(["license:edit"]), "license:edit"),
    ).toBe(true);
    expect(
      await hasEffectivePermission(key(["license:view"]), "license:edit"),
    ).toBe(false);
    vi.mocked(getUserPermissions).mockResolvedValue(new Set());
    expect(
      await hasEffectivePermission(key(["license:edit"]), "license:edit"),
    ).toBe(false);
  });

  it("is false without a user id", async () => {
    expect(
      await hasEffectivePermission(
        { isAdmin: true, orgStatus: "active" },
        "license:edit",
      ),
    ).toBe(false);
  });
});

describe("organization access loaded with the user", () => {
  beforeEach(() => {
    mockPrisma.organization.findUnique.mockResolvedValue(null as never);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  const stored = { features: ["api_keys"], maxAssets: 10, maxUsers: 2 };

  function dbUserWithEntitlements(entitlements: unknown) {
    return {
      ...activeDbUser,
      organization: { ...activeDbUser.organization, entitlements },
    };
  }

  it("selects the status and entitlement columns with the user, in one query", async () => {
    await requireApiAuth();

    expect(mockPrisma.user.findUnique).toHaveBeenCalledTimes(1);
    const args = mockPrisma.user.findUnique.mock.calls[0][0] as {
      select: { organization: unknown };
    };
    expect(args.select.organization).toEqual({
      select: {
        isActive: true,
        suspendedAt: true,
        lockedAt: true,
        entitlements: true,
      },
    });
    expect(mockPrisma.organization.findUnique).not.toHaveBeenCalled();
  });

  it("exposes the stored entitlements of the user's organization", async () => {
    stubCloudMode();
    mockPrisma.user.findUnique.mockResolvedValue(
      dbUserWithEntitlements(stored) as never,
    );

    const user = await requireApiAuth();

    expect(user.entitlements).toEqual(stored);
    expect(mockPrisma.organization.findUnique).not.toHaveBeenCalled();
  });

  it("falls back to the new-organization entitlements when none are stored", async () => {
    stubCloudMode();

    const user = await requireApiAuth();

    expect(user.entitlements).toEqual(TEST_NEW_ORG_ENTITLEMENTS);
  });

  it("gives an organization-less user the new-organization entitlements", async () => {
    stubCloudMode();
    mockPrisma.user.findUnique.mockResolvedValue({
      ...activeDbUser,
      organizationId: null,
      organization: null,
    } as never);

    const user = await requireApiAuth();

    expect(user.organizationId).toBeUndefined();
    expect(user.entitlements).toEqual(TEST_NEW_ORG_ENTITLEMENTS);
  });

  it("ignores restrictive stored entitlements outside cloud mode", async () => {
    mockPrisma.user.findUnique.mockResolvedValue(
      dbUserWithEntitlements({
        features: [],
        maxAssets: 0,
        maxUsers: 0,
      }) as never,
    );

    const user = await requireApiAuth();

    expect(user.entitlements).toEqual(getSelfHostedPolicy().entitlements);
  });

  it("carries the owner's department on the API-key path", async () => {
    vi.mocked(validateApiKey).mockResolvedValue({
      id: "key-1",
      scopes: ["user:view"],
      user: { ...dbUserWithEntitlements(stored), departmentId: "dept-1" },
    } as never);
    vi.mocked(headers).mockResolvedValue(
      new Headers({ authorization: "Bearer at_test_key" }),
    );

    const user = await getAuthUser();

    expect(user.departmentId).toBe("dept-1");
  });

  it("carries the entitlements on the API-key path too", async () => {
    stubCloudMode();
    vi.mocked(validateApiKey).mockResolvedValue({
      id: "key-1",
      scopes: ["asset:view"],
      user: dbUserWithEntitlements(stored),
    } as never);
    vi.mocked(headers).mockResolvedValue(
      new Headers({ authorization: "Bearer at_test_key" }),
    );

    const user = await getAuthUser();

    expect(user.apiKeyId).toBe("key-1");
    expect(user.entitlements).toEqual(stored);
    expect(mockResolveOrgStatus).toHaveBeenCalledWith(
      expect.objectContaining({ entitlements: stored }),
    );
    expect(mockPrisma.organization.findUnique).not.toHaveBeenCalled();
  });
});

describe("requireFeature", () => {
  beforeEach(() => {
    mockPrisma.organization.findUnique.mockResolvedValue(null as never);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  const granted = {
    features: ["scim"],
    maxAssets: null,
    maxUsers: null,
  } satisfies Entitlements;

  function userWith(overrides: Partial<AuthUser> = {}): AuthUser {
    return {
      id: "user-1",
      organizationId: "org-1",
      orgStatus: "active",
      ...overrides,
    };
  }

  it("passes when the user's entitlements include the feature", async () => {
    stubCloudMode();

    await expect(
      requireFeature(userWith({ entitlements: granted }), "scim"),
    ).resolves.toBeUndefined();
    expect(mockPrisma.organization.findUnique).not.toHaveBeenCalled();
  });

  it("throws an EntitlementError when they do not", async () => {
    stubCloudMode();
    const guarded = requireFeature(
      userWith({ entitlements: granted }),
      "procurement",
    );

    await expect(guarded).rejects.toBeInstanceOf(EntitlementError);
    await expect(guarded).rejects.toBeInstanceOf(ForbiddenError);
    await expect(guarded).rejects.toMatchObject({
      code: "feature_not_entitled",
      feature: "procurement",
    });
    await expect(guarded).rejects.toThrow(
      "Forbidden: This feature is not available for your organization",
    );
  });

  it("looks the organization up when the user carries no entitlements", async () => {
    stubCloudMode();
    mockPrisma.organization.findUnique.mockResolvedValue({
      entitlements: granted,
    } as never);

    await expect(requireFeature(userWith(), "scim")).resolves.toBeUndefined();
    await expect(requireFeature(userWith(), "api_keys")).rejects.toMatchObject({
      code: "feature_not_entitled",
    });
    expect(mockPrisma.organization.findUnique).toHaveBeenCalledWith({
      where: { id: "org-1" },
      select: { entitlements: true },
    });
  });

  it("denies a user without an organization what the new-organization entitlements lack, without a query", async () => {
    stubCloudMode();

    await expect(
      requireFeature(userWith({ organizationId: undefined }), "api_keys"),
    ).rejects.toBeInstanceOf(EntitlementError);
    expect(mockPrisma.organization.findUnique).not.toHaveBeenCalled();
  });

  it("always passes outside cloud mode, whatever the user carries", async () => {
    await expect(
      requireFeature(
        userWith({
          entitlements: { features: [], maxAssets: 0, maxUsers: 0 },
        }),
        "scim",
      ),
    ).resolves.toBeUndefined();
    await expect(
      requireFeature(userWith({ organizationId: undefined }), "api_keys"),
    ).resolves.toBeUndefined();
    expect(mockPrisma.organization.findUnique).not.toHaveBeenCalled();
  });
});
