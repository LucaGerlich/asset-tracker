import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  createMockRequest,
  parseResponse,
} from "../../../../tests/setup/test-helpers";

/** Every filter applies, and dates are compared as whole UTC days. */

vi.mock("@/lib/prisma");
vi.mock("@/lib/api-auth");
vi.mock("@/lib/logger");
vi.mock("@/lib/organization-context", () => ({
  getOrganizationContext: vi.fn().mockResolvedValue({
    organization: { id: "org-uuid-001" },
  }),
  scopeToOrganization: (where: object, organizationId?: string | null) => ({
    ...where,
    organizationId: organizationId ?? null,
  }),
}));

import { GET } from "@/app/api/search/advanced/route";
import prisma from "@/lib/prisma";

const db = vi.mocked(prisma, true);

type Filter = {
  field: string;
  op: string;
  value: string;
  isCustom?: boolean;
};

async function search(...filters: Filter[]) {
  const query = new URLSearchParams({
    entity: "asset",
    filters: JSON.stringify(filters),
  });
  const { status } = await parseResponse(
    await GET(createMockRequest(`/api/search/advanced?${query}`)),
  );
  expect(status).toBe(200);
  return db.asset.findMany.mock.calls[0][0]!.where as Record<string, unknown>;
}

const DAY = new Date("2026-12-13T00:00:00.000Z");
const NEXT = new Date("2026-12-14T00:00:00.000Z");
const date = (op: string) => ({
  field: "creation_date",
  op,
  value: "2026-12-13",
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe("advanced search conditions", () => {
  it.each([
    ["eq", { creation_date: { gte: DAY, lt: NEXT } }],
    [
      "neq",
      {
        OR: [{ creation_date: { lt: DAY } }, { creation_date: { gte: NEXT } }],
      },
    ],
    ["gt", { creation_date: { gte: NEXT } }],
    ["gte", { creation_date: { gte: DAY } }],
    ["lt", { creation_date: { lt: DAY } }],
    ["lte", { creation_date: { lt: NEXT } }],
    ["contains", { creation_date: { gte: DAY, lt: NEXT } }],
  ])("date %s", async (op, clause) => {
    expect((await search(date(op))).AND).toEqual([clause]);
  });

  it.each([
    ["eq", 1000],
    ["neq", { not: 1000 }],
    ["gt", { gt: 1000 }],
    ["gte", { gte: 1000 }],
    ["lt", { lt: 1000 }],
    ["lte", { lte: 1000 }],
    ["contains", 1000],
  ])("number %s", async (op, condition) => {
    const where = await search({ field: "purchaseprice", op, value: "1000" });
    expect(where.AND).toEqual([{ purchaseprice: condition }]);
  });

  it.each([
    ["eq", "Mac"],
    ["neq", { not: "Mac" }],
    ["contains", { contains: "Mac", mode: "insensitive" }],
    ["gt", { gt: "Mac" }],
    ["gte", { gte: "Mac" }],
    ["lt", { lt: "Mac" }],
    ["lte", { lte: "Mac" }],
  ])("text %s", async (op, condition) => {
    const where = await search({ field: "assetname", op, value: "Mac" });
    expect(where.AND).toEqual([{ assetname: condition }]);
  });

  it("applies every filter, also several on one field", async () => {
    const where = await search(
      { field: "purchaseprice", op: "gte", value: "1000" },
      { field: "purchaseprice", op: "lte", value: "1500" },
      date("neq"),
      date("lte"),
    );

    expect(where.AND).toHaveLength(4);
    expect(where.organizationId).toBe("org-uuid-001");
  });
});

describe("advanced search on custom fields", () => {
  const FIELD = "99999999-9999-4999-8999-999999999999";
  const matched = async (fieldType: string, op: string, value: string) => {
    const where = await search({ field: FIELD, op, value, isCustom: true });
    return (where.assetid as { in: string[] }).in;
  };

  const stored = (values: string[]) => {
    db.custom_field_values.findMany.mockResolvedValue(
      values.map((value) => ({ entityId: value, value })) as never,
    );
  };

  const define = (fieldType: string) =>
    db.custom_field_definitions.findMany.mockResolvedValue([
      { id: FIELD, fieldType },
    ] as never);

  it.each([
    ["eq", ["1000"]],
    ["neq", ["999", "1500.5"]],
    ["gt", ["1500.5"]],
    ["gte", ["1000", "1500.5"]],
    ["lt", ["999"]],
    ["lte", ["999", "1000"]],
  ])("number %s compares numbers, not text", async (op, expected) => {
    define("number");
    stored(["999", "1000", "1500.5", ""]);

    expect(await matched("number", op, "1000")).toEqual(expected);
  });

  it.each([
    ["eq", ["2026-12-13"]],
    ["neq", ["2026-12-12", "2026-12-14"]],
    ["gt", ["2026-12-14"]],
    ["gte", ["2026-12-13", "2026-12-14"]],
    ["lt", ["2026-12-12"]],
    ["lte", ["2026-12-12", "2026-12-13"]],
  ])("date %s compares days", async (op, expected) => {
    define("date");
    stored(["2026-12-12", "2026-12-13", "2026-12-14", "soon"]);

    expect(await matched("date", op, "2026-12-13")).toEqual(expected);
  });

  it("intersects several filters on one field", async () => {
    define("number");
    stored(["999", "1000", "1500.5"]);

    const where = await search(
      { field: FIELD, op: "gte", value: "1000", isCustom: true },
      { field: FIELD, op: "lt", value: "1500", isCustom: true },
    );

    expect(where.assetid).toEqual({ in: ["1000"] });
  });
});

describe("advanced search values the database cannot hold", () => {
  it.each([
    ["purchaseprice", "gte", "1e999"],
    ["purchaseprice", "eq", "-1e999"],
    ["purchaseprice", "lt", "1e20"],
    ["purchasedate", "lte", "+275760-09-13"],
    ["purchasedate", "gt", "+275760-09-13"],
    ["purchasedate", "eq", "+275760-09-13"],
    ["purchasedate", "gte", "-000001-01-01"],
  ])("%s %s %s is refused", async (field, op, value) => {
    const query = new URLSearchParams({
      entity: "asset",
      filters: JSON.stringify([{ field, op, value }]),
    });
    const { status, body } = await parseResponse(
      await GET(createMockRequest(`/api/search/advanced?${query}`)),
    );
    expect(status).toBe(400);
    expect(JSON.stringify(body)).toContain("Invalid value");
    expect(db.asset.findMany).not.toHaveBeenCalled();
  });
});
