import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createMockRequest } from "../../../../tests/setup/test-helpers";
import { stubCloudMode } from "../../../../tests/setup/cloud-mode";

// Only the edges are mocked (BetterAuth, Prisma, RBAC). The guards and the
// entitlement resolution run for real, so each case follows the whole chain:
// stored value -> resolution -> user -> route gate.
vi.mock("@/lib/prisma");
vi.mock("@/lib/logger");
vi.mock("@/lib/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));
vi.mock("@/lib/rbac", () => ({
  hasPermission: vi.fn(),
  hasAnyPermission: vi.fn(),
}));
vi.mock("@/lib/super-admin", () => ({ isSuperAdmin: vi.fn() }));
vi.mock("@/lib/api-keys", () => ({ validateApiKey: vi.fn() }));
vi.mock("@/lib/cache", () => ({
  cached: vi.fn(async (_key: string, fetcher: () => Promise<unknown>) =>
    fetcher(),
  ),
}));
vi.mock("@/lib/scheduled-reports", () => ({
  computeNextRunAt: vi.fn(() => new Date("2026-10-19T00:00:00.000Z")),
}));
vi.mock("@/lib/organization-context", () => ({
  getOrganizationContext: vi.fn(),
  verifyEntityOrgOwnership: vi.fn(),
  scopeToOrganization: (where: object, organizationId?: string | null) => ({
    ...where,
    organizationId: organizationId ?? null,
  }),
}));

import { GET as advancedReports } from "@/app/api/reports/advanced/route";
import { GET as tcoDashboard } from "@/app/api/dashboard/tco/route";
import { POST as createDefinition } from "@/app/api/admin/custom-fields/route";
import { POST as saveValues } from "@/app/api/custom-fields/values/route";
import { POST as createRule } from "@/app/api/admin/workflows/route";
import { POST as subscribeReport } from "@/app/api/report-schedules/route";
import prisma from "@/lib/prisma";
import { auth } from "@/lib/auth";
import {
  getOrganizationContext,
  verifyEntityOrgOwnership,
} from "@/lib/organization-context";
import { GATED_FEATURES, type GatedFeature } from "@/lib/entitlements-shared";

const mockPrisma = vi.mocked(prisma, true);
const mockAuth = vi.mocked(auth, true);

const ENTITY_ID = "44444444-4444-4444-8444-444444444444";

const post = (url: string, body: Record<string, unknown>) =>
  createMockRequest(url, { method: "POST", body });

/** The calling admin, whose organization row holds `stored` entitlements. */
function signIn(stored: unknown) {
  mockAuth.api.getSession.mockResolvedValue({
    user: { id: "admin-1" },
  } as never);
  mockPrisma.user.findUnique.mockResolvedValue({
    userid: "admin-1",
    username: "ada",
    firstname: "Ada",
    lastname: "Admin",
    email: "ada@example.com",
    isadmin: true,
    canrequest: true,
    organizationId: "org-1",
    departmentId: null,
    isActive: true,
    organization: {
      isActive: true,
      suspendedAt: null,
      lockedAt: null,
      entitlements: stored,
    },
  } as never);
}

const withoutFeature = (feature: GatedFeature) => ({
  features: GATED_FEATURES.filter((candidate) => candidate !== feature),
  maxAssets: null,
  maxUsers: null,
});

const onlyFeature = (feature: GatedFeature) => ({
  features: [feature],
  maxAssets: null,
  maxUsers: null,
});

interface Probe {
  name: string;
  feature: GatedFeature;
  call: () => Promise<Response>;
}

const probes: Probe[] = [
  {
    name: "GET /api/reports/advanced",
    feature: "advanced_reports",
    call: () => advancedReports(),
  },
  {
    name: "GET /api/dashboard/tco",
    feature: "tco_dashboard",
    call: () => tcoDashboard(),
  },
  {
    name: "POST /api/admin/custom-fields",
    feature: "custom_fields",
    call: () =>
      createDefinition(
        post("/api/admin/custom-fields", {
          name: "Cost centre",
          fieldType: "text",
          entityType: "asset",
          isRequired: false,
          displayOrder: 0,
        }),
      ),
  },
  {
    name: "POST /api/custom-fields/values",
    feature: "custom_fields",
    call: () =>
      saveValues(
        post("/api/custom-fields/values", {
          entityId: ENTITY_ID,
          entityType: "asset",
          values: {},
        }),
      ),
  },
  {
    name: "POST /api/admin/workflows",
    feature: "workflow_automation",
    call: () =>
      createRule(
        post("/api/admin/workflows", {
          name: "Warranty alert",
          trigger: "warranty_expiring",
          conditions: [],
          actions: [
            {
              type: "send_email",
              config: { to: "ops@example.com", subject: "S", body: "B" },
            },
          ],
          isActive: true,
        }),
      ),
  },
  {
    name: "POST /api/report-schedules (TCO report)",
    feature: "tco_dashboard",
    call: () =>
      subscribeReport(
        post("/api/report-schedules", {
          reportType: "tco",
          frequency: "weekly",
          format: "csv",
        }),
      ),
  },
];

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getOrganizationContext).mockResolvedValue({
    userId: "admin-1",
    organization: { id: "org-1" },
  } as never);
  vi.mocked(verifyEntityOrgOwnership).mockResolvedValue(true);
  mockPrisma.licence.aggregate.mockResolvedValue({
    _sum: { purchaseprice: null },
  } as never);
  mockPrisma.reportSchedule.findFirst.mockResolvedValue(null);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe.each(probes)("$name", ({ feature, call }) => {
  it("denies an organization whose stored entitlements lack the feature", async () => {
    stubCloudMode();
    signIn(withoutFeature(feature));

    const res = await call();

    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({
      code: "feature_not_entitled",
      feature,
    });
  });

  it("denies an organization with nothing stored: the new-organization entitlements apply", async () => {
    stubCloudMode();
    signIn(null);

    const res = await call();

    expect(res.status).toBe(403);
  });

  it("allows an organization that has the feature", async () => {
    stubCloudMode();
    signIn(onlyFeature(feature));

    const res = await call();

    expect(res.status).toBeLessThan(300);
  });

  it("allows everything outside cloud mode, whatever is stored", async () => {
    signIn({ features: [], maxAssets: 0, maxUsers: 0 });

    const res = await call();

    expect(res.status).toBeLessThan(300);
  });
});
