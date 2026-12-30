/**
 * Deletes every row of an organization in one transaction, or nothing. A dry
 * run does the same and rolls it back.
 */
import { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { schemaName } from "@/lib/db-schema";
import { isTransactionConflict } from "@/lib/db-errors";
import { getOrgStatus } from "@/lib/org-suspension";
import { lockOrganization } from "@/lib/tenant-limits";
import {
  loadOrganizationScope,
  ORGANIZATION_TABLES,
  type OrganizationScope,
} from "@/lib/organization-data";
import {
  deletionOrder,
  quote,
  readCatalog,
  singleKey,
  tableRef,
  type Catalog,
  type ForeignKey,
} from "@/lib/organization-purge/catalog";
import {
  PurgeError,
  type ForeignReference,
} from "@/lib/organization-purge/errors";
import { takePurgeLock } from "@/lib/organization-purge/lock";
import { finishRecord } from "@/lib/organization-purge/record";
import {
  deleteInternalRateKeys,
  deleteShortLivedKeys,
} from "@/lib/organization-purge/short-lived-keys";

const TIMEOUT_MS = 120_000;
const CHUNK = 10_000;

/** Rows per database table; tables without rows are left out. */
export type RowCounts = Record<string, number>;

export interface DeletedRows {
  rows: RowCounts;
  blockers: ForeignReference[];
}

class Rollback extends Error {
  constructor(readonly result: DeletedRows) {
    super("A dry run is never committed");
  }
}

type Delegates = Record<
  string,
  { findMany: (args: object) => Promise<Record<string, unknown>[]> }
>;

/** The exact ids of the organization's rows, in a temporary table. */
async function collectRows(
  db: Prisma.TransactionClient,
  scope: OrganizationScope,
): Promise<RowCounts> {
  await db.$executeRawUnsafe(
    `CREATE TEMPORARY TABLE purge_rows (
       "table" text NOT NULL, "id" text NOT NULL, PRIMARY KEY ("table", "id")
     ) ON COMMIT DROP`,
  );
  const delegates = db as unknown as Delegates;
  const counts: RowCounts = {};
  for (const { model, table, id, rows } of ORGANIZATION_TABLES) {
    const delegate = delegates[model.charAt(0).toLowerCase() + model.slice(1)];
    const found = await delegate.findMany({
      where: rows(scope),
      select: { [id]: true },
    });
    for (let start = 0; start < found.length; start += CHUNK) {
      const ids = found
        .slice(start, start + CHUNK)
        .map((row) => String(row[id]));
      await db.$executeRawUnsafe(
        `INSERT INTO pg_temp.purge_rows
         SELECT $1::text, value FROM jsonb_array_elements_text($2::jsonb)`,
        table,
        JSON.stringify(ids),
      );
    }
    if (found.length > 0) counts[table] = found.length;
  }
  await db.$executeRawUnsafe("ANALYZE pg_temp.purge_rows");
  return counts;
}

/** Rows that stay but point to a row that goes, through this foreign key. */
async function countReferences(
  db: Prisma.TransactionClient,
  catalog: Catalog,
  key: ForeignKey,
  collected: RowCounts,
): Promise<number> {
  const parent = singleKey(catalog, key.parent);
  const join = key.childColumns
    .map((column, i) => `p.${quote(key.parentColumns[i])} = c.${quote(column)}`)
    .join(" AND ");
  const listed = key.childSchema === schemaName && key.child in collected;
  const notListed = listed
    ? `AND NOT EXISTS (SELECT 1 FROM pg_temp.purge_rows AS own
         WHERE own."table" = $2
           AND own."id" = c.${quote(singleKey(catalog, key.child).column)}::text)`
    : "";
  const [{ rows }] = await db.$queryRawUnsafe<{ rows: number }[]>(
    `SELECT count(*)::int AS rows
     FROM ${tableRef(key.child, key.childSchema)} AS c
     WHERE EXISTS (SELECT 1 FROM ${tableRef(key.parent)} AS p
         JOIN pg_temp.purge_rows AS r ON r."table" = $1
           AND p.${quote(parent.column)} = r."id"::${parent.type}
         WHERE ${join})
       ${notListed}`,
    ...(listed ? [key.parent, key.child] : [key.parent]),
  );
  return rows;
}

async function findForeignReferences(
  db: Prisma.TransactionClient,
  catalog: Catalog,
  collected: RowCounts,
): Promise<ForeignReference[]> {
  const found: ForeignReference[] = [];
  for (const key of catalog.foreignKeys) {
    if (!(key.parent in collected)) continue;
    const rows = await countReferences(db, catalog, key, collected);
    if (rows === 0) continue;
    const table =
      key.childSchema === schemaName
        ? key.child
        : `${key.childSchema}.${key.child}`;
    found.push({ table, column: key.childColumns.join(", "), rows });
  }
  return found.sort(
    (a, b) =>
      a.table.localeCompare(b.table) || a.column.localeCompare(b.column),
  );
}

async function deleteCollected(
  db: Prisma.TransactionClient,
  catalog: Catalog,
  collected: RowCounts,
): Promise<void> {
  for (const table of deletionOrder(catalog, Object.keys(collected))) {
    const { column, type } = singleKey(catalog, table);
    await db.$executeRawUnsafe(
      `DELETE FROM ${tableRef(table)} AS t USING pg_temp.purge_rows AS r
       WHERE r."table" = $1 AND t.${quote(column)} = r."id"::${type}`,
      table,
    );
  }
}

async function countAll(
  db: Prisma.TransactionClient,
  tables: string[],
): Promise<RowCounts> {
  const totals: RowCounts = {};
  for (const table of tables) {
    const [{ rows }] = await db.$queryRawUnsafe<{ rows: number }[]>(
      `SELECT count(*)::int AS rows FROM ${tableRef(table)}`,
    );
    totals[table] = rows;
  }
  return totals;
}

/** Whatever was deleted or added beyond the listed rows ends the deletion. */
async function assertTotals(
  db: Prisma.TransactionClient,
  before: RowCounts,
  collected: RowCounts,
): Promise<void> {
  const after = await countAll(db, Object.keys(before));
  const wrong = Object.keys(before).filter(
    (table) => before[table] - (collected[table] ?? 0) !== after[table],
  );
  if (wrong.length > 0) {
    throw new Error(`The totals do not add up for: ${wrong.join(", ")}`);
  }
}

async function run(
  db: Prisma.TransactionClient,
  organizationId: string,
  dryRun: boolean,
): Promise<DeletedRows> {
  await takePurgeLock(db, organizationId);
  await db.$executeRawUnsafe(`SET LOCAL statement_timeout = ${TIMEOUT_MS}`);
  if (!dryRun) await lockOrganization(db, organizationId);
  const organization = await db.organization.findUnique({
    where: { id: organizationId },
    select: { isActive: true, suspendedAt: true, lockedAt: true },
  });
  if (!organization) throw new PurgeError("org_not_found");
  // Whatever unlocked it since the start: an organization in use never goes.
  if (!dryRun && getOrgStatus(organization) !== "locked_out") {
    throw new PurgeError("org_not_locked");
  }

  const catalog = await readCatalog(db);
  const before = await countAll(db, catalog.tables);
  // Everything is read before the first delete: most rows are found through
  // the members, who lose their organization with it.
  const scope = await loadOrganizationScope(db, organizationId);
  const rows = await collectRows(db, scope);
  const blockers = await findForeignReferences(db, catalog, rows);
  if (blockers.length > 0) {
    if (!dryRun) throw new PurgeError("foreign_references", blockers);
    return { rows, blockers };
  }
  if (!dryRun) await deleteShortLivedKeys(db, scope);
  await deleteCollected(db, catalog, rows);
  await assertTotals(db, before, rows);
  if (!dryRun) await finishRecord(db, organizationId, rows);
  return { rows, blockers };
}

export async function deleteRows(
  organizationId: string,
  { dryRun }: { dryRun: boolean },
): Promise<DeletedRows> {
  try {
    const result = await prisma.$transaction(
      async (db) => {
        const deleted = await run(db, organizationId, dryRun);
        if (dryRun) throw new Rollback(deleted);
        return deleted;
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
        timeout: TIMEOUT_MS,
        maxWait: 10_000,
      },
    );
    await deleteInternalRateKeys(organizationId);
    return result;
  } catch (error) {
    if (error instanceof Rollback) return error.result;
    if (isTransactionConflict(error)) {
      throw new PurgeError("purge_conflict", undefined, undefined, {
        cause: error,
      });
    }
    throw error;
  }
}
