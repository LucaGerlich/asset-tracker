import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/prisma");
vi.mock("@/lib/api-auth");
vi.mock("@/lib/logger");
vi.mock("@/lib/rbac", () => ({
  hasPermission: vi.fn().mockResolvedValue(true),
}));
vi.mock("@/lib/organization-context", () => ({
  getOrganizationContext: vi.fn().mockResolvedValue({
    organization: { id: "org-1" },
  }),
  scopeToOrganization: vi.fn((where: Record<string, unknown>) => ({
    ...where,
    organizationId: "org-1",
  })),
}));

import { GET } from "@/app/api/user/route";
import prisma from "@/lib/prisma";
import { requireApiAuth, requirePermission } from "@/lib/api-auth";
import { ForbiddenError } from "@/lib/errors";
import { memberUserSelect } from "@/lib/user-select";

const mockPrisma = vi.mocked(prisma, true);

// The key of an administrator: it still never acts as one
const keyUser = {
  id: "owner-1",
  isAdmin: true,
  organizationId: "org-1",
  departmentId: null,
  apiKeyId: "key-1",
  apiKeyScopes: ["user:view"],
  orgStatus: "active" as const,
};

const get = (query = "") =>
  GET(
    new NextRequest(`http://localhost/api/user${query}`, {
      headers: { authorization: "Bearer at_live_test" },
    }),
  );

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requirePermission).mockResolvedValue(keyUser);
  mockPrisma.user.findMany.mockResolvedValue([]);
  mockPrisma.user.findFirst.mockResolvedValue({ userid: "owner-1" } as never);
  mockPrisma.user.count.mockResolvedValue(0);
});

describe("GET /api/user with an API key", () => {
  it.each(["", "?page=1"])("lists users for user:view (%s)", async (query) => {
    const res = await get(query);

    expect(res.status).toBe(200);
    expect(requirePermission).toHaveBeenCalledWith("user:view");
    expect(requireApiAuth).not.toHaveBeenCalled();
    expect(mockPrisma.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ select: memberUserSelect }),
    );
  });

  it.each(["owner-1", "user-2"])(
    "shows %s with the public columns only",
    async (id) => {
      const res = await get(`?id=${id}`);

      expect(res.status).toBe(200);
      expect(mockPrisma.user.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ select: memberUserSelect }),
      );
      expect(mockPrisma.user.findUnique).not.toHaveBeenCalled();
    },
  );

  it("refuses a key without the user:view scope", async () => {
    vi.mocked(requirePermission).mockRejectedValue(
      new ForbiddenError("api_key_scope", "API key lacks required scope"),
    );

    const res = await get();

    expect(res.status).toBe(403);
    expect(mockPrisma.user.findMany).not.toHaveBeenCalled();
  });
});
