import { describe, it, expect, vi, beforeEach } from "vitest";

// Automock for the Prisma client (see src/lib/__mocks__/prisma.ts).
vi.mock("@/lib/prisma");

vi.mock("@/lib/organization-context", () => ({
  getOrganizationContext: vi.fn(),
}));

import * as data from "@/lib/data";
import {
  getAssetById,
  getAssetOptions,
  getLocationOptions,
  getUserById,
  getUserOptions,
  publicUserSelect,
} from "@/lib/data";
import prisma from "@/lib/prisma";
import { getOrganizationContext } from "@/lib/organization-context";

const mockPrisma = vi.mocked(prisma, true);
const mockGetOrgContext = vi.mocked(getOrganizationContext);

const ORG_ID = "org-uuid-001";

beforeEach(() => {
  vi.clearAllMocks();
  mockGetOrgContext.mockResolvedValue({
    organization: { id: ORG_ID, name: "Acme", slug: "acme", settings: null },
    userId: "user-uuid-001",
    departmentId: null,
    isAdmin: false,
    permissions: new Set(),
  } as any);
});

describe("data.ts org scoping — getAssetById", () => {
  it("scopes the lookup to the caller's organization", async () => {
    mockPrisma.asset.findFirst.mockResolvedValue({
      assetid: "asset-1",
      organizationId: ORG_ID,
    } as any);

    await getAssetById("asset-1");

    expect(mockPrisma.asset.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          assetid: "asset-1",
          organizationId: ORG_ID,
        }),
      }),
    );
  });

  it("throws when the asset does not belong to the caller's organization", async () => {
    // A cross-org UUID guess resolves to no row once findFirst is scoped.
    mockPrisma.asset.findFirst.mockResolvedValue(null);

    await expect(getAssetById("asset-1")).rejects.toThrow();
  });

  it("throws (fails closed) when there is no organization context", async () => {
    mockGetOrgContext.mockResolvedValue(null);

    await expect(getAssetById("asset-1")).rejects.toThrow(
      "Organization context required",
    );
  });
});

/** Columns that must never reach a client component through a user row. */
const SECRET_USER_COLUMNS = [
  "password",
  "ldapDN",
  "externalId",
  "scimProviderId",
  "scimLastSync",
  "lastSyncedAt",
  "image",
  "emailVerified",
  "twoFactorEnabled",
];

describe("data.ts getUserById — no secrets in the returned row", () => {
  it("selects an explicit, secret-free column set", async () => {
    mockPrisma.user.findFirst.mockResolvedValue({ userid: "user-1" } as never);

    await getUserById("user-1", { isAdmin: true });

    const args = mockPrisma.user.findFirst.mock.calls[0][0] as {
      where: Record<string, unknown>;
      select?: Record<string, boolean>;
    };
    expect(args.where).toMatchObject({
      userid: "user-1",
      organizationId: ORG_ID,
    });
    expect(args.select).toBeDefined();
    for (const column of SECRET_USER_COLUMNS) {
      expect(args.select).not.toHaveProperty(column);
    }
  });

  it("still selects every column the user pages render", async () => {
    // user/[id]/page.tsx, UserResources and UserEditForm read exactly these.
    for (const column of [
      "userid",
      "firstname",
      "lastname",
      "username",
      "email",
      "lan",
      "isadmin",
      "canrequest",
      "departmentId",
      "accessExpiresAt",
      "creation_date",
      "change_date",
    ]) {
      expect(publicUserSelect).toHaveProperty(column, true);
    }
  });

  it("throws when the user is outside the caller's organization", async () => {
    mockPrisma.user.findFirst.mockResolvedValue(null);

    await expect(getUserById("user-1", { isAdmin: true })).rejects.toThrow();
  });
});

describe("data.ts getUsers — the department tree of the viewer", () => {
  const viewer = {
    id: "viewer-1",
    isAdmin: false,
    departmentId: "dept-a",
    organizationId: ORG_ID,
  };
  const listWhere = () => mockPrisma.user.findMany.mock.calls[0][0]?.where;

  beforeEach(() => {
    mockPrisma.user.findUnique.mockResolvedValue(null);
    mockPrisma.user.findMany.mockResolvedValue([]);
    mockPrisma.department.findMany.mockResolvedValue([
      { id: "dept-a", parentId: null },
      { id: "dept-a1", parentId: "dept-a" },
      { id: "dept-b", parentId: null },
    ] as never);
  });

  it("limits a viewer to the own department and those below it", async () => {
    await data.getUsers(viewer);

    expect(listWhere()).toEqual({
      AND: [
        { organizationId: ORG_ID },
        { departmentId: { in: ["dept-a", "dept-a1"] } },
      ],
    });
  });

  it("shows a viewer without a department only the own record", async () => {
    await data.getUsers({ ...viewer, departmentId: null });

    expect(listWhere()).toEqual({
      AND: [{ organizationId: ORG_ID }, { userid: "viewer-1" }],
    });
  });

  it("limits a single record in the same way", async () => {
    mockPrisma.user.findFirst.mockResolvedValue(null);

    await expect(getUserById("colleague", viewer)).rejects.toThrow();

    expect(mockPrisma.user.findFirst.mock.calls[0][0]?.where).toEqual({
      AND: [
        { userid: "colleague", organizationId: ORG_ID },
        { departmentId: { in: ["dept-a", "dept-a1"] } },
      ],
    });
  });

  it("shows an administrator the whole organization, without secrets", async () => {
    await data.getUsers({ ...viewer, isAdmin: true });

    expect(listWhere()).toEqual({ organizationId: ORG_ID });
    const args = mockPrisma.user.findMany.mock.calls[0][0];
    for (const column of SECRET_USER_COLUMNS) {
      expect(args?.select).not.toHaveProperty(column);
    }
  });
});

describe("data.ts picker options — scoped to the caller's organization", () => {
  it("getUserOptions reads names only, of the organization", async () => {
    await getUserOptions();

    expect(mockPrisma.user.findMany).toHaveBeenCalledWith({
      where: { organizationId: ORG_ID },
      select: {
        userid: true,
        firstname: true,
        lastname: true,
        isActive: true,
      },
      orderBy: { firstname: "asc" },
    });
  });

  it("getAssetOptions filters assets by organization", async () => {
    await getAssetOptions();

    expect(mockPrisma.asset.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { organizationId: ORG_ID } }),
    );
  });

  it("getLocationOptions filters locations by organization", async () => {
    await getLocationOptions();

    expect(mockPrisma.location.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { organizationId: ORG_ID } }),
    );
  });

  it("fails closed without an organization context", async () => {
    mockGetOrgContext.mockResolvedValue(null);

    await expect(getUserOptions()).rejects.toThrow(
      "Organization context required",
    );
    await expect(getAssetOptions()).rejects.toThrow(
      "Organization context required",
    );
    await expect(getLocationOptions()).rejects.toThrow(
      "Organization context required",
    );
    expect(mockPrisma.user.findMany).not.toHaveBeenCalled();
    expect(mockPrisma.asset.findMany).not.toHaveBeenCalled();
    expect(mockPrisma.location.findMany).not.toHaveBeenCalled();
  });
});

describe("data.ts has no unscoped write helpers", () => {
  it("does not export updateUser or updateUserAsset", () => {
    expect(data).not.toHaveProperty("updateUser");
    expect(data).not.toHaveProperty("updateUserAsset");
  });
});

describe("data.ts history — only the columns a timeline shows", () => {
  it("reads no IP address or user agent", async () => {
    mockPrisma.audit_logs.findMany.mockResolvedValue([]);

    await data.getEntityHistory("kit", "kit-1");

    const args = mockPrisma.audit_logs.findMany.mock.calls[0][0];
    expect(args).not.toHaveProperty("include");
    expect(Object.keys(args?.select ?? {}).sort()).toEqual([
      "action",
      "createdAt",
      "details",
      "entity",
      "entityId",
      "id",
      "user",
    ]);
  });
});

describe("data.ts history — maintenance in an asset's history", () => {
  const whereFor = async (permissions: string[]) => {
    mockGetOrgContext.mockResolvedValue({
      organization: { id: ORG_ID },
      userId: "u-viewer",
      permissions: new Set(permissions),
    } as any);
    mockPrisma.audit_logs.findMany.mockResolvedValue([]);
    await data.getEntityHistory("asset", "asset-1");
    return JSON.stringify(
      mockPrisma.audit_logs.findMany.mock.calls[0][0]?.where,
    );
  };

  it("is read only for whoever may see maintenance", async () => {
    expect(await whereFor(["asset:view"])).not.toContain("maintenance");
    vi.clearAllMocks();
    expect(await whereFor(["asset:edit"])).toContain("maintenance");
  });
});

describe("data.ts history — client data in details", () => {
  // As the sign-in hook writes it.
  const alert = JSON.stringify({
    type: "suspicious_login",
    reasons: [
      "New IP address: 10.0.0.7 not seen for this user in the last 30 days",
      "Impossible travel: login from 10.0.0.7 within 1 minute(s) of login from 10.0.0.8",
    ],
    ip: "10.0.0.7",
    userAgent: "Mozilla/5.0",
  });
  const revoke = JSON.stringify({
    type: "session_revoke",
    deviceName: "macOS - Firefox",
    ipAddress: "10.0.0.9",
  });

  const detailsFor = async (permissions: string[]) => {
    mockGetOrgContext.mockResolvedValue({
      organization: { id: ORG_ID },
      userId: "u-viewer",
      permissions: new Set(["user:view", ...permissions]),
    } as any);
    const row = { entity: "user", entityId: "u-1", user: { userid: "u-1" } };
    mockPrisma.audit_logs.findMany.mockResolvedValue([
      { ...row, id: "1", details: alert },
      { ...row, id: "2", details: revoke },
      { ...row, id: "3", details: null },
      { ...row, id: "4", details: "plain text" },
    ] as any);
    const entries = await data.getHistory({ userId: "u-1" });
    return entries.map((entry) => entry.details);
  };

  it("drops addresses and browser details without audit:view", async () => {
    const details = await detailsFor([]);

    expect(details.join()).not.toMatch(/10\.0\.0|Mozilla|Firefox/);
    expect(details).toEqual([
      JSON.stringify({ type: "suspicious_login" }),
      JSON.stringify({ type: "session_revoke" }),
      null,
      null,
    ]);
  });

  it("keeps the details with audit:view", async () => {
    expect((await detailsFor(["audit:view"]))[0]).toBe(alert);
  });
});
