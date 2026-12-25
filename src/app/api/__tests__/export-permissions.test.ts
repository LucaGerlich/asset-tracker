import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/prisma");
vi.mock("@/lib/api-auth");
vi.mock("@/lib/logger");
vi.mock("@/lib/organization-context", () => ({
  getOrganizationContext: vi.fn().mockResolvedValue(null),
  scopeToOrganization: vi.fn().mockReturnValue({}),
}));
vi.mock("@/lib/streaming-export", () => ({
  buildStreamingCsvResponse: vi.fn(() => new Response("ok", { status: 200 })),
}));

import { GET } from "@/app/api/export/route";
import { requirePermission, hasEffectivePermission } from "@/lib/api-auth";
import { buildStreamingCsvResponse } from "@/lib/streaming-export";
import prisma from "@/lib/prisma";
import { sealLicenceKey } from "@/lib/licence-key";
import { ForbiddenError, UnauthorizedError } from "@/lib/errors";
import { createMockRequest } from "../../../../tests/setup/test-helpers";

beforeEach(() => {
  vi.clearAllMocks();
  process.env.ENCRYPTION_KEY =
    "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
});

describe("GET /api/export report:export", () => {
  it.each(["assets", "users", "licences", "accessories", "consumables"])(
    "requires report:export for %s",
    async (entity) => {
      await GET(createMockRequest(`/api/export?entity=${entity}&format=csv`));
      expect(requirePermission).toHaveBeenCalledWith("report:export");
    },
  );

  it("returns 403 without report:export even with the view permission", async () => {
    vi.mocked(requirePermission).mockImplementation(async (...permissions) => {
      if (permissions.includes("report:export")) {
        throw new ForbiddenError(
          "insufficient_permission",
          "Insufficient permissions",
        );
      }
      return {
        id: "u1",
        isAdmin: false,
        orgStatus: "active" as const,
      };
    });

    const res = await GET(createMockRequest("/api/export?entity=licences"));

    expect(res.status).toBe(403);
    expect(buildStreamingCsvResponse).not.toHaveBeenCalled();
  });
});

describe("GET /api/export licence keys", () => {
  const stored = () => sealLicenceKey("ABCD-EFGH-1234").licencekey;

  async function exportedRows(canEdit: boolean) {
    vi.mocked(requirePermission).mockResolvedValue({
      id: "u1",
      isAdmin: false,
      orgStatus: "active" as const,
    });
    vi.mocked(hasEffectivePermission).mockResolvedValue(canEdit);
    vi.mocked(prisma.licence.findMany).mockResolvedValue([
      { licencekey: stored(), licensedtoemail: "a@b.test" },
      { licencekey: "LEGACY-PLAIN-0042", licensedtoemail: null },
    ] as never);
    await GET(createMockRequest("/api/export?entity=licences&format=csv"));
    const config = vi.mocked(buildStreamingCsvResponse).mock.calls[0][0];
    return config.fetchBatch({ skip: 0, take: 10 });
  }

  it("masks keys without license:edit", async () => {
    const rows = await exportedRows(false);
    expect(rows.map((r) => r.licencekey)).toEqual(["••••1234", "••••0042"]);
  });

  it("exports full keys with license:edit", async () => {
    const rows = await exportedRows(true);
    expect(rows.map((r) => r.licencekey)).toEqual([
      "ABCD-EFGH-1234",
      "LEGACY-PLAIN-0042",
    ]);
  });
});

describe("GET /api/export of users", () => {
  const exportedWhere = async (format: string, isAdmin: boolean) => {
    vi.mocked(requirePermission).mockResolvedValue({
      id: "u1",
      isAdmin,
      departmentId: "dept-a",
      organizationId: "org-1",
      orgStatus: "active" as const,
    });
    vi.mocked(prisma.department.findMany).mockResolvedValue([
      { id: "dept-a1", parentId: "dept-a" },
      { id: "dept-b", parentId: null },
    ] as never);
    vi.mocked(prisma.user.findMany).mockResolvedValue([]);
    await GET(createMockRequest(`/api/export?entity=users&format=${format}`));
    if (format === "csv") {
      const config = vi.mocked(buildStreamingCsvResponse).mock.calls[0][0];
      await config.fetchBatch({ skip: 0, take: 10 });
    }
    return vi.mocked(prisma.user.findMany).mock.calls[0][0]?.where;
  };

  it.each(["csv", "xlsx"])(
    "%s holds the same people as the user list",
    async (format) => {
      expect(await exportedWhere(format, false)).toEqual({
        AND: [{}, { departmentId: { in: ["dept-a", "dept-a1"] } }],
      });
      vi.clearAllMocks();
      expect(await exportedWhere(format, true)).toEqual({});
    },
  );
});

describe("GET /api/export permissions", () => {
  it.each([
    ["assets", "asset:view"],
    ["users", "user:view"],
    ["licences", "license:view"],
    ["accessories", "accessory:view"],
    ["consumables", "consumable:view"],
    ["depreciation", "asset:view"],
  ])("requires %s export to hold %s", async (entity, permission) => {
    const res = await GET(
      createMockRequest(`/api/export?entity=${entity}&format=csv`),
    );

    expect(res.status).toBe(200);
    expect(requirePermission).toHaveBeenCalledWith(permission);
  });

  it("returns 403 when the caller lacks the entity permission", async () => {
    vi.mocked(requirePermission).mockRejectedValueOnce(
      new ForbiddenError("insufficient_permission", "Insufficient permissions"),
    );

    const res = await GET(createMockRequest("/api/export?entity=users"));

    expect(res.status).toBe(403);
  });

  it("rejects an unknown entity without checking permissions", async () => {
    const res = await GET(createMockRequest("/api/export?entity=bogus"));

    expect(res.status).toBe(400);
  });
});

describe("GET /api/export without a session", () => {
  it.each(["entity=nope", "entity=assets&format=pdf", ""])(
    "answers 401 before looking at %j",
    async (query) => {
      vi.mocked(requirePermission).mockRejectedValue(new UnauthorizedError());

      const res = await GET(createMockRequest(`/api/export?${query}`));

      expect(res.status).toBe(401);
    },
  );
});
