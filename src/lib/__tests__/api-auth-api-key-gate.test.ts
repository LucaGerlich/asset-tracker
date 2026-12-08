import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { stubCloudMode } from "../../../tests/setup/cloud-mode";

vi.mock("@/lib/prisma");
vi.mock("@/lib/logger");
vi.mock("next/headers", () => ({ headers: vi.fn() }));
vi.mock("@/lib/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));
vi.mock("@/lib/api-keys", () => ({ validateApiKey: vi.fn() }));
vi.mock("@/lib/rbac", () => ({
  hasPermission: vi.fn().mockResolvedValue(true),
  hasAnyPermission: vi.fn(),
  getUserPermissions: vi.fn(),
}));
vi.mock("@/lib/super-admin", () => ({ isSuperAdmin: vi.fn() }));

import { headers } from "next/headers";
import { getAuthUser, requirePermission } from "@/lib/api-auth";
import { getUserPermissions, hasPermission } from "@/lib/rbac";
import { validateApiKey } from "@/lib/api-keys";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { EntitlementError, ForbiddenError } from "@/lib/errors";

const mockPrisma = vi.mocked(prisma, true);
const mockAuth = vi.mocked(auth, true);

const WITH_API_KEYS = { features: ["api_keys"], maxAssets: 100, maxUsers: 3 };
const WITHOUT_API_KEYS = {
  features: ["procurement"],
  maxAssets: 100,
  maxUsers: 3,
};

interface OrgOverrides {
  suspendedAt?: Date | null;
  lockedAt?: Date | null;
}

function orgRow(entitlements: unknown, overrides: OrgOverrides = {}) {
  return {
    isActive: true,
    suspendedAt: null,
    lockedAt: null,
    entitlements,
    ...overrides,
  };
}

function userRow(organization: ReturnType<typeof orgRow> | null) {
  return {
    userid: "user-1",
    username: "jdoe",
    firstname: "Jane",
    lastname: "Doe",
    email: "jane@example.com",
    isadmin: false,
    canrequest: true,
    organizationId: organization ? "org-1" : null,
    departmentId: null,
    isActive: true,
    organization,
  };
}

/** The request authenticates with an API key whose owner sits in `organization`. */
function useApiKey(organization: ReturnType<typeof orgRow> | null) {
  vi.mocked(headers).mockResolvedValue(
    new Headers({ authorization: "Bearer at_test_key" }),
  );
  vi.mocked(validateApiKey).mockResolvedValue({
    id: "key-1",
    scopes: ["asset:view"],
    user: userRow(organization),
  } as never);
}

/** The request authenticates with a browser session. */
function useSession(organization: ReturnType<typeof orgRow> | null) {
  vi.mocked(headers).mockResolvedValue(new Headers());
  mockAuth.api.getSession.mockResolvedValue({
    user: { id: "user-1" },
  } as never);
  mockPrisma.user.findUnique.mockResolvedValue(userRow(organization) as never);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getUserPermissions).mockResolvedValue(new Set(["asset:view"]));
  vi.mocked(hasPermission).mockResolvedValue(true);
  stubCloudMode();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("API key use-time gate (api_keys)", () => {
  it("accepts a key while the organization has API keys", async () => {
    useApiKey(orgRow(WITH_API_KEYS));

    const user = await requirePermission("asset:view");

    expect(user.apiKeyId).toBe("key-1");
    expect(user.orgStatus).toBe("active");
  });

  it("refuses a key once the organization lost API keys", async () => {
    useApiKey(orgRow(WITHOUT_API_KEYS));

    const error = await getAuthUser().catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(EntitlementError);
    expect(error).toBeInstanceOf(ForbiddenError);
    expect(error).toMatchObject({
      code: "feature_not_entitled",
      feature: "api_keys",
    });
  });

  it("applies the new-organization entitlements when none are stored", async () => {
    // stubCloudMode() configures NEW_ORG_ENTITLEMENTS without any feature.
    useApiKey(orgRow(null));

    await expect(requirePermission("asset:view")).rejects.toMatchObject({
      code: "feature_not_entitled",
      feature: "api_keys",
    });
  });

  it("refuses the key of a user without an organization", async () => {
    useApiKey(null);

    await expect(requirePermission("asset:view")).rejects.toMatchObject({
      code: "feature_not_entitled",
      feature: "api_keys",
    });
  });

  it("lets a locked organization answer org_locked instead of the entitlement denial", async () => {
    useApiKey(orgRow(WITHOUT_API_KEYS, { lockedAt: new Date() }));

    await expect(requirePermission("asset:view")).rejects.toMatchObject({
      code: "org_locked",
    });
  });

  it("keeps the key of a read-only organization working while it has API keys", async () => {
    useApiKey(orgRow(WITH_API_KEYS, { suspendedAt: new Date() }));

    const user = await requirePermission("asset:view");

    expect(user.orgStatus).toBe("read_only");
    expect(user.apiKeyId).toBe("key-1");
  });

  it("ignores restrictive stored entitlements outside cloud mode", async () => {
    vi.unstubAllEnvs();
    useApiKey(orgRow(WITHOUT_API_KEYS));

    const user = await requirePermission("asset:view");

    expect(user.apiKeyId).toBe("key-1");
  });

  it("does not gate browser sessions, so the key list and deletion stay open", async () => {
    useSession(orgRow(WITHOUT_API_KEYS));

    const user = await requirePermission("asset:view");

    expect(user.id).toBe("user-1");
    expect(user.apiKeyId).toBeUndefined();
  });

  it("still answers Unauthorized for a key that does not validate", async () => {
    vi.mocked(headers).mockResolvedValue(
      new Headers({ authorization: "Bearer at_test_key" }),
    );
    vi.mocked(validateApiKey).mockResolvedValue(null);

    await expect(requirePermission("asset:view")).rejects.toThrow(
      "Unauthorized",
    );
  });
});
