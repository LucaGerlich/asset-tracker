import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  stubCloudMode,
  TEST_NEW_ORG_ENTITLEMENTS,
} from "../../../tests/setup/cloud-mode";

vi.mock("@/lib/prisma");
vi.mock("@/lib/logger");

import prisma from "@/lib/prisma";
import { logger } from "@/lib/logger";
import { getSelfHostedPolicy } from "@/lib/self-hosted-policy";
import {
  getCachedOrgAccess,
  getOrgAccess,
  orgAccessSelect,
  resolveOrgAccess,
  type OrgAccessCache,
} from "@/lib/org-access";

const mockPrisma = vi.mocked(prisma, true);

const DAY_MS = 24 * 60 * 60 * 1000;
const STORED = { features: ["api_keys", "scim"], maxAssets: 50, maxUsers: 5 };
const activeOrg = {
  isActive: true,
  suspendedAt: null,
  lockedAt: null,
  entitlements: STORED,
};

beforeEach(() => {
  vi.clearAllMocks();
  mockPrisma.organization.findUnique.mockResolvedValue(null as never);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("orgAccessSelect", () => {
  it("selects the status columns and the entitlements, nothing else", () => {
    expect(orgAccessSelect).toEqual({
      isActive: true,
      suspendedAt: true,
      lockedAt: true,
      entitlements: true,
    });
  });
});

describe("resolveOrgAccess outside cloud mode", () => {
  it("is active and unrestricted whatever the row holds (stale SaaS data)", () => {
    const access = resolveOrgAccess(
      {
        isActive: false,
        suspendedAt: new Date(Date.now() - 30 * DAY_MS),
        lockedAt: new Date(),
        entitlements: { features: [], maxAssets: 0, maxUsers: 0 },
      },
      "org-1",
    );

    expect(access).toEqual({
      status: getSelfHostedPolicy().status,
      entitlements: getSelfHostedPolicy().entitlements,
    });
  });

  it("is active and unrestricted without an organization", () => {
    expect(resolveOrgAccess(null, null)).toEqual({
      status: "active",
      entitlements: getSelfHostedPolicy().entitlements,
    });
  });
});

describe("resolveOrgAccess in cloud mode", () => {
  beforeEach(() => {
    stubCloudMode();
  });

  it("combines the derived status with the stored entitlements", () => {
    expect(resolveOrgAccess(activeOrg, "org-1")).toEqual({
      status: "active",
      entitlements: STORED,
    });
  });

  it("locks out an otherwise active org that has lockedAt, and keeps its entitlements", () => {
    expect(
      resolveOrgAccess({ ...activeOrg, lockedAt: new Date() }, "org-1"),
    ).toEqual({ status: "locked_out", entitlements: STORED });
  });

  it("is read-only inside the suspension grace period", () => {
    expect(
      resolveOrgAccess(
        { ...activeOrg, suspendedAt: new Date(Date.now() - 2 * DAY_MS) },
        "org-1",
      ).status,
    ).toBe("read_only");
  });

  it("falls back to the new-organization entitlements when none are stored", () => {
    expect(
      resolveOrgAccess({ ...activeOrg, entitlements: null }, "org-1")
        .entitlements,
    ).toEqual(TEST_NEW_ORG_ENTITLEMENTS);
  });

  it("falls back and logs for an invalid stored value without touching the status", () => {
    const access = resolveOrgAccess(
      { ...activeOrg, entitlements: "garbage" },
      "org-1",
    );

    expect(access).toEqual({
      status: "active",
      entitlements: TEST_NEW_ORG_ENTITLEMENTS,
    });
    expect(logger.error).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ organizationId: "org-1" }),
    );
  });

  it("gives a caller without an organization an active status and the new-organization entitlements", () => {
    expect(resolveOrgAccess(null, null)).toEqual({
      status: "active",
      entitlements: TEST_NEW_ORG_ENTITLEMENTS,
    });
  });
});

describe("getOrgAccess", () => {
  it("is active and unrestricted outside cloud mode and never queries", async () => {
    expect(await getOrgAccess("org-1")).toEqual({
      status: "active",
      entitlements: getSelfHostedPolicy().entitlements,
    });
    expect(mockPrisma.organization.findUnique).not.toHaveBeenCalled();
  });

  it("does not query without an organization id in cloud mode", async () => {
    stubCloudMode();

    expect(await getOrgAccess(null)).toEqual({
      status: "active",
      entitlements: TEST_NEW_ORG_ENTITLEMENTS,
    });
    expect(mockPrisma.organization.findUnique).not.toHaveBeenCalled();
  });

  it("reads the status and entitlement columns in one query by primary key", async () => {
    stubCloudMode();
    mockPrisma.organization.findUnique.mockResolvedValue(activeOrg as never);

    expect(await getOrgAccess("org-1")).toEqual({
      status: "active",
      entitlements: STORED,
    });
    expect(mockPrisma.organization.findUnique).toHaveBeenCalledTimes(1);
    expect(mockPrisma.organization.findUnique).toHaveBeenCalledWith({
      where: { id: "org-1" },
      select: orgAccessSelect,
    });
  });

  it("treats a missing row as active with the new-organization entitlements", async () => {
    stubCloudMode();

    expect(await getOrgAccess("org-gone")).toEqual({
      status: "active",
      entitlements: TEST_NEW_ORG_ENTITLEMENTS,
    });
  });
});

describe("getCachedOrgAccess", () => {
  beforeEach(() => {
    stubCloudMode();
    mockPrisma.organization.findUnique.mockResolvedValue(activeOrg as never);
  });

  it("reads an organization once per cache, even for concurrent callers", async () => {
    const cache: OrgAccessCache = new Map();

    const [first, second] = await Promise.all([
      getCachedOrgAccess("org-1", cache),
      getCachedOrgAccess("org-1", cache),
    ]);
    const third = await getCachedOrgAccess("org-1", cache);

    expect(second).toBe(first);
    expect(third).toBe(first);
    expect(mockPrisma.organization.findUnique).toHaveBeenCalledTimes(1);
  });

  it("keeps organizations apart", async () => {
    const cache: OrgAccessCache = new Map();

    await getCachedOrgAccess("org-1", cache);
    await getCachedOrgAccess("org-2", cache);

    expect(mockPrisma.organization.findUnique).toHaveBeenCalledTimes(2);
  });

  it("starts fresh with a new cache", async () => {
    await getCachedOrgAccess("org-1", new Map());
    await getCachedOrgAccess("org-1", new Map());

    expect(mockPrisma.organization.findUnique).toHaveBeenCalledTimes(2);
  });

  it("does not cache a failed read", async () => {
    mockPrisma.organization.findUnique
      .mockRejectedValueOnce(new Error("db down"))
      .mockResolvedValueOnce(activeOrg as never);
    const cache: OrgAccessCache = new Map();

    await expect(getCachedOrgAccess("org-1", cache)).rejects.toThrow("db down");
    expect(cache.has("org-1")).toBe(false);

    const access = await getCachedOrgAccess("org-1", cache);

    expect(access.status).toBe("active");
    expect(mockPrisma.organization.findUnique).toHaveBeenCalledTimes(2);
  });
});
