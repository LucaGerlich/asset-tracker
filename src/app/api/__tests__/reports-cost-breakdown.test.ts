import { describe, it, expect, vi, type Mock } from "vitest";
import { parseResponse } from "../../../../tests/setup/test-helpers";

vi.mock("@/lib/prisma");
vi.mock("@/lib/api-auth");
vi.mock("@/lib/logger");
vi.mock("@/lib/organization-context", () => ({
  getOrganizationContext: vi
    .fn()
    .mockResolvedValue({ organization: { id: "org-a" } }),
  scopeToOrganization: (where: object, organizationId?: string | null) => ({
    ...where,
    organizationId: organizationId ?? null,
  }),
}));

import { GET } from "@/app/api/reports/advanced/route";
import prisma from "@/lib/prisma";

const db = vi.mocked(prisma, true);

/** Two categories of one kind with one name, holding 100 and 30. */
const sums = (column: string) =>
  [
    { [column]: "c1", _sum: { purchaseprice: 100 } },
    { [column]: "c2", _sum: { purchaseprice: 30 } },
  ] as never;
const named = (id: string, name: string) =>
  [
    { [id]: "c1", [name]: "Printer" },
    { [id]: "c2", [name]: "Printer" },
  ] as never;

describe("GET /api/reports/advanced cost breakdown", () => {
  it("adds up categories that share a name", async () => {
    (db.asset.groupBy as unknown as Mock).mockImplementation((async (args: {
      by: string[];
    }) =>
      args.by[0] === "assetcategorytypeid"
        ? sums("assetcategorytypeid")
        : []) as never);
    (db.accessories.groupBy as unknown as Mock).mockResolvedValue(
      sums("accessoriecategorytypeid"),
    );
    (db.consumable.groupBy as unknown as Mock).mockResolvedValue(
      sums("consumablecategorytypeid"),
    );
    (db.licence.groupBy as unknown as Mock).mockResolvedValue(
      sums("licencecategorytypeid"),
    );
    db.assetCategoryType.findMany.mockResolvedValue(
      named("assetcategorytypeid", "assetcategorytypename"),
    );
    db.accessorieCategoryType.findMany.mockResolvedValue(
      named("accessoriecategorytypeid", "accessoriecategorytypename"),
    );
    db.consumableCategoryType.findMany.mockResolvedValue(
      named("consumablecategorytypeid", "consumablecategorytypename"),
    );
    db.licenceCategoryType.findMany.mockResolvedValue(
      named("licencecategorytypeid", "licencecategorytypename"),
    );

    const { status, body } = await parseResponse(await GET());

    expect(status).toBe(200);
    expect((body as { costBreakdown: unknown }).costBreakdown).toEqual([
      {
        category: "Printer",
        assets: 130,
        accessories: 130,
        consumables: 130,
        licences: 130,
      },
    ]);
  });
});
