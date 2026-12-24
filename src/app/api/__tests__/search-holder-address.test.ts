import { describe, it, expect, vi, beforeEach } from "vitest";
import { createMockRequest } from "../../../../tests/setup/test-helpers";

vi.mock("@/lib/prisma");
vi.mock("@/lib/api-auth");
vi.mock("@/lib/logger");
vi.mock("@/lib/organization-context", () => ({
  getOrganizationContext: vi.fn().mockResolvedValue({
    organization: { id: "org-uuid-001" },
    isAdmin: false,
    permissions: new Set(["license:view"]),
  }),
  scopeToOrganization: <T extends Record<string, unknown>>(
    where: T,
    organizationId?: string | null,
  ) => ({ ...where, organizationId: organizationId ?? null }),
}));

import { GET } from "@/app/api/search/advanced/route";
import prisma from "@/lib/prisma";
import {
  hasEffectivePermission,
  requireEffectivePermission,
} from "@/lib/api-auth";
import { ForbiddenError } from "@/lib/errors";

const mockPrisma = vi.mocked(prisma, true);

const search = (field: string) =>
  GET(
    createMockRequest(
      `/api/search/advanced?entity=licence&filters=${encodeURIComponent(
        JSON.stringify([{ field, op: "contains", value: "1" }]),
      )}`,
    ),
  );

const row = { licenceid: "l1", licensedtoemail: "holder@example.com" };

const mayViewUsers = (allowed: boolean) => {
  vi.mocked(hasEffectivePermission).mockResolvedValue(allowed);
  vi.mocked(requireEffectivePermission).mockImplementation(
    async (_user, ...permissions) => {
      if (!allowed && !permissions.includes("license:view")) {
        throw new ForbiddenError("insufficient_permission", "No");
      }
    },
  );
};

beforeEach(() => {
  vi.clearAllMocks();
  mockPrisma.licence.findMany.mockResolvedValue([row] as never);
  mockPrisma.licence.count.mockResolvedValue(1);
});

describe("licence search and the holder address", () => {
  it("leaves it out of the results without the right to see holders", async () => {
    mayViewUsers(false);

    const res = await search("notes");

    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: object[] };
    expect(body.data[0]).not.toHaveProperty("licensedtoemail");
  });

  it("refuses to filter on it without that right", async () => {
    mayViewUsers(false);

    const res = await search("licensedtoemail");

    expect(res.status).toBe(403);
    expect(mockPrisma.licence.findMany).not.toHaveBeenCalled();
  });

  it("returns it with the right", async () => {
    mayViewUsers(true);

    const res = await search("licensedtoemail");

    const body = (await res.json()) as { data: object[] };
    expect(body.data[0]).toHaveProperty("licensedtoemail", row.licensedtoemail);
  });
});
