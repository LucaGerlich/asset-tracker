/**
 * Tables, keys and foreign keys as the database has them. The deletion is
 * checked and ordered by these, not by what the code believes.
 */
import type { Prisma } from "@prisma/client";
import { qualifiedTable, schemaName } from "@/lib/db-schema";

/** The migrations, the purge record and what expires by itself. */
const UNCOUNTED = [
  "_prisma_migrations",
  "organization_purges",
  "cache",
  "rate_limits",
  "account_lockouts",
];

export interface PrimaryKey {
  column: string;
  type: string;
}

export interface ForeignKey {
  childSchema: string;
  child: string;
  parent: string;
  childColumns: string[];
  parentColumns: string[];
}

export interface Catalog {
  /** Every table whose rows are counted before and after. */
  tables: string[];
  primaryKeys: Map<string, PrimaryKey[]>;
  foreignKeys: ForeignKey[];
}

export function quote(identifier: string): string {
  return `"${identifier.replaceAll('"', '""')}"`;
}

/** A foreign key can come from a table of another schema. */
export function tableRef(table: string, schema: string = schemaName): string {
  return schema === schemaName
    ? qualifiedTable(table.replaceAll('"', '""'))
    : `${quote(schema)}.${quote(table)}`;
}

async function readTables(db: Prisma.TransactionClient): Promise<string[]> {
  const tables = await db.$queryRawUnsafe<{ name: string }[]>(
    `SELECT c.relname::text AS "name" FROM pg_class c
     JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = $1 AND c.relkind IN ('r', 'p')
       AND NOT c.relispartition
     ORDER BY 1`,
    schemaName,
  );
  return tables
    .map((table) => table.name)
    .filter((name) => !UNCOUNTED.includes(name));
}

async function readPrimaryKeys(
  db: Prisma.TransactionClient,
): Promise<Map<string, PrimaryKey[]>> {
  const columns = await db.$queryRawUnsafe<(PrimaryKey & { table: string })[]>(
    `SELECT c.relname::text AS "table", a.attname::text AS "column",
       format_type(a.atttypid, NULL) AS "type"
     FROM pg_index i
     JOIN pg_class c ON c.oid = i.indrelid
     JOIN pg_namespace n ON n.oid = c.relnamespace
     JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = ANY(i.indkey)
     WHERE i.indisprimary AND n.nspname = $1`,
    schemaName,
  );
  const keys = new Map<string, PrimaryKey[]>();
  for (const { table, column, type } of columns) {
    keys.set(table, [...(keys.get(table) ?? []), { column, type }]);
  }
  return keys;
}

const columnNames = (relation: string, numbers: string) =>
  `(SELECT array_agg(a.attname::text ORDER BY u.position)
    FROM unnest(${numbers}) WITH ORDINALITY u(number, position)
    JOIN pg_attribute a
      ON a.attrelid = ${relation} AND a.attnum = u.number)`;

function readForeignKeys(db: Prisma.TransactionClient): Promise<ForeignKey[]> {
  return db.$queryRawUnsafe<ForeignKey[]>(
    `SELECT cn.nspname::text AS "childSchema", c.relname::text AS "child",
       p.relname::text AS "parent",
       ${columnNames("k.conrelid", "k.conkey")} AS "childColumns",
       ${columnNames("k.confrelid", "k.confkey")} AS "parentColumns"
     FROM pg_constraint k
     JOIN pg_class c ON c.oid = k.conrelid
     JOIN pg_namespace cn ON cn.oid = c.relnamespace
     JOIN pg_class p ON p.oid = k.confrelid
     JOIN pg_namespace pn ON pn.oid = p.relnamespace
     WHERE k.contype = 'f' AND k.conparentid = 0 AND pn.nspname = $1`,
    schemaName,
  );
}

export async function readCatalog(
  db: Prisma.TransactionClient,
): Promise<Catalog> {
  return {
    tables: await readTables(db),
    primaryKeys: await readPrimaryKeys(db),
    foreignKeys: await readForeignKeys(db),
  };
}

export function singleKey(catalog: Catalog, table: string): PrimaryKey {
  const keys = catalog.primaryKeys.get(table);
  if (keys?.length !== 1) {
    throw new Error(`${table} has no primary key of one column`);
  }
  return keys[0];
}

/** Referencing tables before the ones they reference. */
export function deletionOrder(catalog: Catalog, tables: string[]): string[] {
  const chosen = new Set(tables);
  const children = new Map<string, string[]>();
  for (const { childSchema, child, parent } of catalog.foreignKeys) {
    const inside = childSchema === schemaName && chosen.has(child);
    if (inside && chosen.has(parent) && child !== parent) {
      children.set(parent, [...(children.get(parent) ?? []), child]);
    }
  }
  const order: string[] = [];
  const visiting = new Set<string>();
  const visit = (table: string) => {
    if (order.includes(table)) return;
    if (visiting.has(table)) throw new Error(`Circular reference at ${table}`);
    visiting.add(table);
    children.get(table)?.forEach(visit);
    visiting.delete(table);
    order.push(table);
  };
  // Deleting an assignment adds an asset event, which has to go with the rest.
  const first = (table: string) => Number(table === "userAssets");
  [...tables].sort((a, b) => first(b) - first(a)).forEach(visit);
  return order;
}
