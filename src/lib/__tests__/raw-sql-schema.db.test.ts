import { randomUUID } from "node:crypto";
import { describe, it, expect, vi } from "vitest";
import prisma from "@/lib/prisma";
import { logger } from "@/lib/logger";
import { dispatchAssetEvents } from "@/lib/asset-events";
import { searchIdsByFullText } from "@/lib/fulltext-search";
import { lockItem } from "@/lib/item-lock";
import { PERSONAL_TABLES } from "@/lib/personal-data";
import { findMentions } from "@/lib/personal-data-search";
import { lockOrganization } from "@/lib/tenant-limits";

// Integration test: runs the raw SQL that names a table against Postgres, so a
// statement that misses the schema in DB_SCHEMA fails here. CI uses the default
// schema for it; with "public" an unqualified or hardcoded name would go
// unnoticed. Same gate as user-email-query.db.test.ts: only with an explicit
// ALLOW_DESTRUCTIVE_DB_TESTS=1, never decided by the DATABASE_URL host.
const describeDb =
  process.env.DATABASE_URL && process.env.ALLOW_DESTRUCTIVE_DB_TESTS === "1"
    ? describe
    : describe.skip;

const DB_TEST = { timeout: 30_000 };

describeDb("raw SQL in the configured schema", () => {
  it.each([
    "asset",
    "accessory",
    "component",
    "consumable",
    "licence",
  ] as const)("locks a row of %s", DB_TEST, async (type) => {
    await expect(
      prisma.$transaction((tx) =>
        lockItem(tx, type, randomUUID(), randomUUID()),
      ),
    ).resolves.toBe(false);
  });

  it("locks an organization", DB_TEST, async () => {
    await expect(
      prisma.$transaction((tx) => lockOrganization(tx, randomUUID())),
    ).resolves.toBeUndefined();
  });

  it.each([
    "asset",
    "accessories",
    "consumable",
    "components",
    "licence",
    "user",
  ] as const)("searches the full-text index of %s", DB_TEST, async (table) => {
    // A failed query resolves to null and callers fall back to ILIKE.
    await expect(
      searchIdsByFullText(table, randomUUID(), "laptop"),
    ).resolves.toEqual({ ids: [], truncated: false });
  });

  it.each(PERSONAL_TABLES.filter((table) => table.json))(
    "searches the JSON columns of $model",
    DB_TEST,
    async (table) => {
      const scope = { organizationId: randomUUID(), userId: randomUUID() };
      await expect(
        findMentions(prisma, table, scope, {
          ...scope,
          firstname: "Test",
          lastname: "Person",
          username: null,
          email: "person@example.test",
          namesake: false,
        }),
      ).resolves.toEqual([]);
    },
  );

  it("takes waiting asset events", DB_TEST, async () => {
    const logged = vi.spyOn(logger, "error");
    // No status on either side: the row is taken without starting a rule.
    const { id } = await prisma.assetEvent.create({
      data: { assetId: randomUUID(), kind: "status" },
    });

    await dispatchAssetEvents();

    expect(logged).not.toHaveBeenCalled();
    await expect(
      prisma.assetEvent.findUnique({ where: { id } }),
    ).resolves.toBeNull();
  });
});
