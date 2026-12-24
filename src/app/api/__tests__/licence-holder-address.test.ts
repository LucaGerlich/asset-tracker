import { describe, it, expect, vi, beforeEach } from "vitest";
import { createMockRequest } from "../../../../tests/setup/test-helpers";

/**
 * The address a licence is registered to names a person. It reaches only
 * those who may view users, or assign or edit licences.
 */

vi.mock("@/lib/prisma");
vi.mock("@/lib/api-auth");
vi.mock("@/lib/logger");
vi.mock("@/lib/organization-context", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/organization-context")>()),
  getOrganizationContext: vi
    .fn()
    .mockResolvedValue({ organization: { id: "org-uuid-001" } }),
}));
vi.mock("@/lib/fulltext-search", () => ({
  searchIdsByFullText: vi.fn().mockResolvedValue({ ids: ["l1"] }),
}));

import { GET as listLicences } from "@/app/api/licence/route";
import { GET as exportData } from "@/app/api/export/route";
import prisma from "@/lib/prisma";
import { hasEffectivePermission } from "@/lib/api-auth";
import { getKitItemNames } from "@/lib/kit-items";

const db = vi.mocked(prisma, true);
const ADDRESS = "holder@example.com";
const row = {
  licenceid: "11111111-1111-4111-8111-111111111111",
  licencekey: null,
  licensedtoemail: ADDRESS,
  seatCount: 1,
  _count: { seatAssignments: 0 },
};

const holding = (...held: string[]) =>
  vi
    .mocked(hasEffectivePermission)
    .mockImplementation(async (_user, permission) => held.includes(permission));

beforeEach(() => {
  vi.clearAllMocks();
  db.licence.findMany.mockResolvedValue([row] as never);
  db.licence.count.mockResolvedValue(1);
});

describe("GET /api/licence", () => {
  const list = async (query = "") =>
    (await listLicences(createMockRequest(`/api/licence${query}`))).text();

  it.each(["", "?page=1"])("leaves the address out (%s)", async (query) => {
    holding();
    expect(await list(query)).not.toContain(ADDRESS);
  });

  it.each(["user:view", "license:assign", "license:edit"])(
    "returns it with %s",
    async (permission) => {
      holding(permission);
      expect(await list()).toContain(ADDRESS);
    },
  );

  it("does not search by the address without the right", async () => {
    holding();
    await list("?page=1&search=holder");

    expect(db.licence.findMany.mock.calls[0][0]?.where).toMatchObject({
      licenceid: { in: [] },
    });
  });
});

describe("GET /api/export?entity=licences", () => {
  const exported = async () =>
    (
      await exportData(
        createMockRequest("/api/export?entity=licences&format=csv"),
      )
    ).text();

  it("has no address column without the right", async () => {
    holding();
    const csv = await exported();

    expect(csv).not.toContain(ADDRESS);
    expect(csv).not.toContain("Licensed To");
  });

  it("has it with the right", async () => {
    holding("user:view");
    expect(await exported()).toContain(ADDRESS);
  });
});

describe("the name of a licence on a kit", () => {
  const line = [{ entityType: "licence", entityId: row.licenceid }];
  const name = async (holder: boolean) =>
    (
      await getKitItemNames(db as never, line, "org-uuid-001", {
        key: false,
        holder,
      })
    ).get(row.licenceid);

  it("carries the address only for who may see it", async () => {
    expect(await name(false)).toBe("Licence (11111111)");
    expect(await name(true)).toBe(`Licence (${ADDRESS})`);
  });
});
