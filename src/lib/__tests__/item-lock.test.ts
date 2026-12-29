import { describe, it, expect, vi } from "vitest";
import type { Prisma } from "@prisma/client";
import { lockItem } from "@/lib/item-lock";

const SCHEMA = process.env.DB_SCHEMA || "assettool";
const ID = "00000000-0000-4000-8000-000000000001";
const ORG = "00000000-0000-4000-8000-0000000000aa";

const makeTx = (rows: unknown[]) => {
  const $queryRaw = vi.fn().mockResolvedValue(rows);
  return {
    tx: { $queryRaw } as unknown as Prisma.TransactionClient,
    $queryRaw,
  };
};

const sqlOf = (call: unknown) => call as { sql: string; values: unknown[] };

describe("lockItem", () => {
  it("locks the row with FOR UPDATE and binds id and organisation", async () => {
    const { tx, $queryRaw } = makeTx([{ "?column?": 1 }]);
    await expect(lockItem(tx, "asset", ID, ORG)).resolves.toBe(true);
    const query = sqlOf($queryRaw.mock.calls[0][0]);
    expect(query.sql).toContain(`FROM "${SCHEMA}"."asset"`);
    expect(query.sql).toContain('"assetid" = ?::uuid');
    expect(query.sql).toContain('"organizationId" = ?::uuid');
    expect(query.sql).toMatch(/FOR UPDATE$/);
    expect(query.values).toEqual([ID, ORG]);
  });

  it.each([
    ["accessory", "accessories", "accessorieid"],
    ["consumable", "consumable", "consumableid"],
    ["licence", "licence", "licenceid"],
  ] as const)("uses the fixed table of %s", async (type, table, column) => {
    const { tx, $queryRaw } = makeTx([{}]);
    await lockItem(tx, type, ID, ORG);
    const query = sqlOf($queryRaw.mock.calls[0][0]);
    expect(query.sql).toContain(`"${SCHEMA}"."${table}"`);
    expect(query.sql).toContain(`"${column}"`);
  });

  it("returns false when no row matches", async () => {
    const { tx } = makeTx([]);
    await expect(lockItem(tx, "asset", ID, ORG)).resolves.toBe(false);
  });

  it("matches organisation-less items only for a caller without organisation", async () => {
    const { tx, $queryRaw } = makeTx([{}]);
    await lockItem(tx, "asset", ID, null);
    const query = sqlOf($queryRaw.mock.calls[0][0]);
    expect(query.sql).toContain('"organizationId" IS NULL');
    expect(query.values).toEqual([ID]);
  });

  it("refuses an id that is not a uuid without querying", async () => {
    const { tx, $queryRaw } = makeTx([{}]);
    await expect(
      lockItem(tx, "asset", "1; DROP TABLE asset", ORG),
    ).resolves.toBe(false);
    expect($queryRaw).not.toHaveBeenCalled();
  });
});
