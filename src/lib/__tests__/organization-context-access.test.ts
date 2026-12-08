import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { stubCloudMode } from "../../../tests/setup/cloud-mode";

const db = vi.hoisted(() => ({
  user: { findUnique: vi.fn() },
}));

vi.mock("@/lib/prisma", () => ({ default: db }));
vi.mock("@/lib/logger");
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: vi.fn() } } }));
vi.mock("next/headers", () => ({
  headers: vi.fn().mockResolvedValue(new Headers()),
}));

import { auth } from "@/lib/auth";
import { getOrganizationContext } from "@/lib/organization-context";
import { getSelfHostedPolicy } from "@/lib/self-hosted-policy";

const STORED = { features: ["scim"], maxAssets: 5, maxUsers: 2 };

function dbUser(organization: Record<string, unknown> | null) {
  return {
    userid: "user-1",
    isadmin: true,
    isActive: true,
    departmentId: null,
    organizationId: organization ? "org-1" : null,
    organization,
    roles: [],
  };
}

const orgRow = {
  id: "org-1",
  name: "Org",
  slug: "org",
  settings: null,
  isActive: true,
  suspendedAt: null,
  lockedAt: null,
  entitlements: STORED,
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(auth.api.getSession).mockResolvedValue({
    user: { id: "user-1" },
  } as never);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("getOrganizationContext access", () => {
  it("carries the status and entitlements resolved from the loaded row in cloud mode", async () => {
    stubCloudMode();
    db.user.findUnique.mockResolvedValue(
      dbUser({ ...orgRow, lockedAt: new Date() }),
    );

    const ctx = await getOrganizationContext();

    expect(ctx?.orgStatus).toBe("locked_out");
    expect(ctx?.entitlements).toEqual(STORED);
  });

  it("follows the self-hosted policy outside cloud mode, whatever the row holds", async () => {
    db.user.findUnique.mockResolvedValue(
      dbUser({
        ...orgRow,
        lockedAt: new Date(),
        entitlements: { features: [], maxAssets: 0, maxUsers: 0 },
      }),
    );

    const ctx = await getOrganizationContext();

    expect(ctx?.orgStatus).toBe(getSelfHostedPolicy().status);
    expect(ctx?.entitlements).toEqual(getSelfHostedPolicy().entitlements);
  });
});
