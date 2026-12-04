import { describe, it, expect, vi, beforeEach } from "vitest";
import { createMockRequest } from "../../../../tests/setup/test-helpers";

vi.mock("@/lib/prisma");
vi.mock("@/lib/logger");
vi.mock("@/lib/api-auth", () => ({
  requirePermission: vi.fn().mockResolvedValue({
    id: "u-1",
    isAdmin: true,
    organizationId: "org-uuid-001",
  }),
}));
vi.mock("@/lib/organization-context", () => ({
  getOrganizationContext: vi
    .fn()
    .mockResolvedValue({ organization: { id: "org-uuid-001" } }),
  scopeToOrganization: vi.fn((where: Record<string, unknown>) => ({
    ...where,
    organizationId: "org-uuid-001",
  })),
}));
vi.mock("@/lib/fulltext-search", () => ({
  searchIdsByFullText: vi.fn(),
}));

import { GET } from "@/app/api/asset/route";
import prisma from "@/lib/prisma";
import { searchIdsByFullText } from "@/lib/fulltext-search";

const mockPrisma = vi.mocked(prisma, true);
const mockFullText = vi.mocked(searchIdsByFullText);

beforeEach(() => {
  vi.clearAllMocks();
  mockPrisma.asset.findMany.mockResolvedValue([] as never);
  mockPrisma.asset.count.mockResolvedValue(0 as never);
});

async function whereOf(search: string) {
  await GET(createMockRequest(`/api/asset?page=1&search=${search}`));
  return mockPrisma.asset.findMany.mock.calls[0][0]?.where as Record<
    string,
    unknown
  >;
}

describe("asset search fallback", () => {
  it("falls back to ILIKE when full-text finds nothing", async () => {
    mockFullText.mockResolvedValue({ ids: [], truncated: false });

    const where = await whereOf("LAP-00");

    expect(where.assetid).toBeUndefined();
    expect(where.OR).toEqual([
      { assetname: { contains: "LAP-00", mode: "insensitive" } },
      { assettag: { contains: "LAP-00", mode: "insensitive" } },
      { serialnumber: { contains: "LAP-00", mode: "insensitive" } },
    ]);
  });

  it("falls back to ILIKE when the full-text query fails", async () => {
    mockFullText.mockResolvedValue(null);
    const where = await whereOf("mac");
    expect(where.OR).toBeDefined();
  });

  it("uses the full-text ids when there are matches", async () => {
    mockFullText.mockResolvedValue({ ids: ["a-1"], truncated: false });
    const where = await whereOf("mac");
    expect(where.assetid).toEqual({ in: ["a-1"] });
    expect(where.OR).toBeUndefined();
  });
});
