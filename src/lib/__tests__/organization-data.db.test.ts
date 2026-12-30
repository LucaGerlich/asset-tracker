import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { describe, expect, it } from "vitest";
import prisma from "@/lib/prisma";
import {
  loadOrganizationScope,
  ORGANIZATION_TABLES,
  type OrganizationScope,
} from "@/lib/organization-data";
import { fillTenant, type FilledTenant } from "./helpers/fill-tenant";

// Integration test: fills two organizations and checks that the list finds
// exactly their rows. Same gate as raw-sql-schema.db.test.ts: only with an
// explicit ALLOW_DESTRUCTIVE_DB_TESTS=1, never decided by the DATABASE_URL host.
const describeDb =
  process.env.DATABASE_URL && process.env.ALLOW_DESTRUCTIVE_DB_TESTS === "1"
    ? describe
    : describe.skip;

const DB_TEST = { timeout: 60_000 };
const ROLLBACK = new Error("rollback");

type Ids = Record<string, string[]>;

/** The ids the list finds for an organization, per table. */
async function idsFound(
  db: Prisma.TransactionClient,
  scope: OrganizationScope,
  forExport = false,
): Promise<Ids> {
  const delegates = db as unknown as Record<
    string,
    { findMany: (args: object) => Promise<Record<string, unknown>[]> }
  >;
  const found: Ids = {};
  for (const { model, table, id, rows, exportRows } of ORGANIZATION_TABLES) {
    const delegate = delegates[model.charAt(0).toLowerCase() + model.slice(1)];
    const matches = await delegate.findMany({
      where: (forExport && exportRows ? exportRows : rows)(scope),
      select: { [id]: true },
    });
    found[table] = matches.map((row) => String(row[id])).sort();
  }
  return found;
}

const sorted = (ids: Ids): Ids =>
  Object.fromEntries(
    Object.entries(ids).map(([table, list]) => [table, [...list].sort()]),
  );

/** Rows of the platform that no organization may claim. */
async function addPlatformRows(
  db: Prisma.TransactionClient,
  someUserId: string,
) {
  const name = `platform-${randomUUID()}`;
  await db.role.create({ data: { name, permissions: [] } });
  const webhook = await db.webhook.create({
    data: { name, url: "https://example.test", isActive: false },
  });
  await db.webhookDelivery.create({
    data: { webhookId: webhook.id, event: name, payload: { data: {} } },
  });
  await db.system_settings.create({
    data: {
      settingKey: name,
      settingValue: someUserId,
      settingType: "string",
      category: "test",
      updatedAt: new Date(),
    },
  });
}

const marker = (letter: string) => `${letter}${randomUUID().slice(0, 6)}`;

/** Nothing of it is committed, so other test files never see these rows. */
async function inRolledBackTransaction(
  work: (db: Prisma.TransactionClient) => Promise<void>,
): Promise<void> {
  await prisma
    .$transaction(async (db) => {
      await work(db);
      throw ROLLBACK;
    }, DB_TEST)
    .catch((error: unknown) => {
      if (error !== ROLLBACK) throw error;
    });
}

describeDb("the rows of an organization", () => {
  it("are exactly what the list finds, in every table", DB_TEST, async () => {
    await inRolledBackTransaction(async (db) => {
      const tenants: FilledTenant[] = [
        await fillTenant(db, marker("A")),
        await fillTenant(db, marker("B")),
      ];
      await addPlatformRows(db, tenants[0].memberId);
      const listed = ORGANIZATION_TABLES.map((table) => table.table).sort();

      for (const { organizationId, ids } of tenants) {
        // The filler took its tables from the database itself.
        expect(Object.keys(ids).sort()).toEqual(listed);
        expect(listed.filter((table) => ids[table].length === 0)).toEqual([]);

        const scope = await loadOrganizationScope(db, organizationId);
        expect(await idsFound(db, scope)).toEqual(sorted(ids));

        // The export leaves out what outsiders wrote about the organization
        // and what went to the operator's webhook.
        const exported = await idsFound(db, scope, true);
        const [byMember, forOrganization, , , onMember] = ids.audit_logs;
        expect(exported).toEqual({
          ...sorted(ids),
          audit_logs: [byMember, forOrganization, onMember].sort(),
          webhook_deliveries: [ids.webhook_deliveries[0]],
        });
      }

      const nobody = await loadOrganizationScope(db, randomUUID());
      const nothing = await idsFound(db, nobody);
      expect(Object.values(nothing).flat()).toEqual([]);
    });
  });
});
