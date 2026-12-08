import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  createMockRequest,
  parseResponse,
} from "../../../../tests/setup/test-helpers";
import { stubCloudMode } from "../../../../tests/setup/cloud-mode";

// The real guards run here (session, org status, entitlements): the point is
// that what the database holds for the user's organization decides the
// answer, through the single query that loads the user.
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: vi.fn() } } }));
vi.mock("@/lib/prisma");
vi.mock("@/lib/logger");
vi.mock("@/lib/api-keys", () => ({
  validateApiKey: vi.fn(),
  generateApiKey: vi.fn().mockResolvedValue({
    key: "at_live_test",
    prefix: "at_live_",
    hash: "hash",
  }),
}));
vi.mock("@/lib/organization-context", () => ({
  getOrganizationContext: vi
    .fn()
    .mockResolvedValue({ organization: { id: "org-1" } }),
  scopeToOrganization: vi.fn((where: object) => ({
    ...where,
    organizationId: "org-1",
  })),
}));

import { POST as createRequest } from "@/app/api/procurement/requests/route";
import { POST as createApiKey } from "@/app/api/admin/api-keys/route";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { logger } from "@/lib/logger";

const mockAuth = vi.mocked(auth, true);
const mockPrisma = vi.mocked(prisma, true);

const DAY_MS = 24 * 60 * 60 * 1000;
const PROCUREMENT_ONLY = {
  features: ["procurement"],
  maxAssets: null,
  maxUsers: null,
};
const API_KEYS_ONLY = {
  features: ["api_keys"],
  maxAssets: null,
  maxUsers: null,
};
const NOTHING = { features: [], maxAssets: 100, maxUsers: 3 };
const DENIED_MESSAGE =
  "Forbidden: This feature is not available for your organization";

interface OrgRow {
  isActive: boolean;
  suspendedAt: Date | null;
  lockedAt: Date | null;
  entitlements: unknown;
}

/** An admin whose organization row is the default row plus the overrides; null means no organization. */
function givenAdminOf(overrides: Partial<OrgRow> | null): void {
  const organization =
    overrides === null
      ? null
      : {
          isActive: true,
          suspendedAt: null,
          lockedAt: null,
          entitlements: null,
          ...overrides,
        };
  mockPrisma.user.findUnique.mockResolvedValue({
    userid: "user-1",
    username: "ada",
    firstname: "Ada",
    lastname: "Admin",
    email: "ada@example.com",
    isadmin: true,
    canrequest: true,
    organizationId: organization ? "org-1" : null,
    departmentId: null,
    isActive: true,
    organization,
  } as never);
}

// A gated write route: past the gate an empty body fails validation (400),
// so "not 403" proves the feature check let the request through.
const createProcurementRequest = () =>
  createRequest(
    createMockRequest("/api/procurement/requests", {
      method: "POST",
      body: {},
    }),
  );
const createKey = () =>
  createApiKey(
    createMockRequest("/api/admin/api-keys", {
      method: "POST",
      body: { name: "CI", scopes: ["asset:view"] },
    }),
  );

beforeEach(() => {
  vi.clearAllMocks();
  mockAuth.api.getSession.mockResolvedValue({
    user: { id: "user-1" },
  } as never);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("cloud mode", () => {
  beforeEach(() => {
    stubCloudMode();
  });

  it("answers 403 feature_not_entitled on a procurement route when the org lacks the feature", async () => {
    givenAdminOf({ entitlements: API_KEYS_ONLY });

    const { status, body } = await parseResponse(
      await createProcurementRequest(),
    );

    expect(status).toBe(403);
    expect(body).toEqual({
      error: DENIED_MESSAGE,
      code: "feature_not_entitled",
      feature: "procurement",
    });
    expect(mockPrisma.purchaseRequest.create).not.toHaveBeenCalled();
    expect(mockPrisma.organization.findUnique).not.toHaveBeenCalled();
  });

  it("serves the route when the org has the feature", async () => {
    givenAdminOf({ entitlements: PROCUREMENT_ONLY });

    const { status } = await parseResponse(await createProcurementRequest());

    expect(status).not.toBe(403);
  });

  it("treats NULL entitlements as the new-organization entitlements", async () => {
    givenAdminOf({ entitlements: null });

    const { status } = await parseResponse(await createProcurementRequest());

    expect(status).toBe(403);
  });

  it("treats an invalid stored value like NULL and logs it with the org id", async () => {
    givenAdminOf({
      entitlements: { features: "everything", maxAssets: null, maxUsers: null },
    });

    const { status } = await parseResponse(await createProcurementRequest());

    expect(status).toBe(403);
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining("invalid"),
      expect.objectContaining({ organizationId: "org-1" }),
    );
  });

  it("ignores unknown stored features and keeps the known ones", async () => {
    givenAdminOf({
      entitlements: {
        features: ["white_label", "procurement"],
        maxAssets: null,
        maxUsers: null,
      },
    });

    const { status } = await parseResponse(await createProcurementRequest());

    expect(status).not.toBe(403);
  });

  it("gives an admin without an organization only the new-organization features", async () => {
    givenAdminOf(null);

    expect((await createProcurementRequest()).status).toBe(403);

    vi.stubEnv("NEW_ORG_ENTITLEMENTS", JSON.stringify(PROCUREMENT_ONLY));
    expect((await createProcurementRequest()).status).not.toBe(403);
    expect((await createKey()).status).toBe(403);
  });

  it("lets a control-plane lock beat a granted feature", async () => {
    givenAdminOf({ entitlements: PROCUREMENT_ONLY, lockedAt: new Date() });

    const { status, body } = await parseResponse(
      await createProcurementRequest(),
    );

    expect(status).toBe(403);
    expect(body).toEqual({
      error: "Forbidden: Organization suspended",
      code: "org_locked",
    });
  });

  it("refuses to create an API key without the api_keys feature and creates nothing", async () => {
    givenAdminOf({ entitlements: PROCUREMENT_ONLY });

    const { status, body } = await parseResponse(await createKey());

    expect(status).toBe(403);
    expect(body).toEqual({
      error: DENIED_MESSAGE,
      code: "feature_not_entitled",
      feature: "api_keys",
    });
    expect(mockPrisma.apiKey.create).not.toHaveBeenCalled();
  });

  it("creates an API key when the org has the api_keys feature", async () => {
    givenAdminOf({ entitlements: API_KEYS_ONLY });

    const { status } = await parseResponse(await createKey());

    expect(status).toBe(201);
    expect(mockPrisma.apiKey.create).toHaveBeenCalledTimes(1);
  });
});

describe("outside cloud mode (stale SaaS data)", () => {
  const staleSaasRow: Partial<OrgRow> = {
    suspendedAt: new Date(Date.now() - 400 * DAY_MS),
    lockedAt: new Date(),
    entitlements: NOTHING,
  };

  beforeEach(() => {
    vi.stubEnv("CONTROL_PLANE_SECRET", "");
  });

  it("ignores restrictive entitlements, a lock and an old suspension on every gate", async () => {
    givenAdminOf(staleSaasRow);

    expect((await createProcurementRequest()).status).not.toBe(403);
    expect((await createKey()).status).toBe(201);
  });

  it("gives an admin without an organization every feature", async () => {
    givenAdminOf(null);

    expect((await createProcurementRequest()).status).not.toBe(403);
    expect((await createKey()).status).toBe(201);
  });
});
