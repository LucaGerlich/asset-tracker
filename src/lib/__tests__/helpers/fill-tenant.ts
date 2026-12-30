/**
 * A test organization with rows in every table that can hold some.
 *
 * The tables, columns and foreign keys come from the database catalog, not from
 * src/lib/organization-data.ts, so that a test can check that list against it.
 * A new table is filled without a change here unless a link to its organization
 * has no foreign key. Call it in a transaction that is rolled back: other test
 * files share the database, and some of them take or count every row.
 */
import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { qualifiedTable } from "@/lib/db-schema";

/** Tables that never hold rows of one organization. */
const NOT_OF_ONE_ORGANIZATION = [
  "_prisma_migrations",
  "account_lockouts",
  "cache",
  "email_templates",
  "organization_purges",
  "rate_limits",
];

/** Tables a row points into without a foreign key. */
const LOOSE_LINKS: Record<string, string[]> = {
  approval_requests: ["asset_reservations"],
  asset_events: ["asset"],
  asset_transfers: ["location"],
  audit_logs: ["asset"],
  custom_field_values: ["asset"],
  item_requests: ["asset"],
  kit_items: ["assetCategoryType"],
  system_settings: ["user"],
  userHistory: ["asset"],
  verification: ["user"],
};

const SECRET_COLUMNS = new Set([
  "accessKey",
  "accessToken",
  "backupCodes",
  "body",
  "error",
  "idToken",
  "keyHash",
  "keyPrefix",
  "lastError",
  "licencekeyHash",
  "password",
  "refreshToken",
  "response",
  "secret",
  "secretKey",
  "stripeCustomerId",
  "stripeSubscriptionId",
  "token",
]);

interface Column {
  table: string;
  name: string;
  /** Type without length, as the catalog names it. */
  type: string;
  /** Length limit of a varchar column. */
  length: number | null;
  notNull: boolean;
  hasDefault: boolean;
  isPrimary: boolean;
  /** Table a foreign key on this column points to. */
  references: string | null;
}

/** A column value as text; the database casts it to the column's type. */
type Values = Record<string, string | null>;

export interface FilledTenant {
  organizationId: string;
  adminId: string;
  memberId: string;
  deactivatedId: string;
  /** Primary keys of the organization's rows, per database table. */
  ids: Record<string, string[]>;
}

function schemaName(): string {
  return process.env.DB_SCHEMA || "assettool";
}

async function readCatalog(
  db: Prisma.TransactionClient,
): Promise<Map<string, Column[]>> {
  const columns = await db.$queryRawUnsafe<Column[]>(
    `SELECT c.relname::text AS "table", a.attname::text AS "name",
       format_type(a.atttypid, NULL) AS "type",
       CASE WHEN a.atttypid = 'varchar'::regtype AND a.atttypmod > 4
         THEN a.atttypmod - 4 END AS "length",
       a.attnotnull AS "notNull", a.atthasdef AS "hasDefault",
       EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = c.oid
         AND i.indisprimary AND a.attnum = ANY(i.indkey)) AS "isPrimary",
       (SELECT f.relname::text FROM pg_constraint k
         JOIN pg_class f ON f.oid = k.confrelid
         WHERE k.conrelid = c.oid AND k.contype = 'f'
           AND k.conkey = ARRAY[a.attnum] LIMIT 1) AS "references"
     FROM pg_class c
     JOIN pg_namespace n ON n.oid = c.relnamespace
     JOIN pg_attribute a ON a.attrelid = c.oid
     WHERE n.nspname = $1 AND c.relkind IN ('r', 'p')
       AND a.attnum > 0 AND NOT a.attisdropped AND a.attgenerated = ''
     ORDER BY c.relname, a.attnum`,
    schemaName(),
  );
  const tables = new Map<string, Column[]>();
  for (const column of columns) {
    if (NOT_OF_ONE_ORGANIZATION.includes(column.table)) continue;
    tables.set(column.table, [...(tables.get(column.table) ?? []), column]);
  }
  return tables;
}

/** Referenced tables first, organizations and users before everything else. */
function insertOrder(tables: Map<string, Column[]>): string[] {
  const order: string[] = [];
  const visiting = new Set<string>();
  const visit = (table: string) => {
    if (order.includes(table)) return;
    if (visiting.has(table)) throw new Error(`Circular reference at ${table}`);
    visiting.add(table);
    const targets = (tables.get(table) ?? []).flatMap(
      (column) => column.references ?? [],
    );
    for (const target of [...targets, ...(LOOSE_LINKS[table] ?? [])]) {
      if (target !== table) visit(target);
    }
    visiting.delete(table);
    order.push(table);
  };
  ["organizations", "user", ...tables.keys()].forEach(visit);
  return order;
}

interface Context {
  marker: string;
  organizationId: string;
  /** Primary keys made so far, per table. */
  ids: Record<string, string[]>;
}

const unique = () => randomUUID().slice(0, 8);

/** Text that carries the marker, cut to what the column holds. */
function textFor(column: Column, { marker }: Context): string {
  const { table, name } = column;
  const isSecret =
    SECRET_COLUMNS.has(name) || (table === "verification" && name === "value");
  let text = `${marker}-${unique()}`;
  if (isSecret) text = `SECRET-${text}`;
  else if (/email|recipient/i.test(name)) {
    text = `${unique()}.${marker}@example.test`;
  }
  return text.slice(0, column.length ?? text.length);
}

/** The value of a column that no row asks for, or undefined to leave it out. */
function valueFor(column: Column, context: Context): string | undefined {
  const { table, name, type, references, notNull, hasDefault } = column;
  if (column.isPrimary && hasDefault) return undefined;
  if (name === "organizationId" || /^(from|to)OrgId$/.test(name)) {
    return context.organizationId;
  }
  if (references) {
    // A row cannot point to one of its own table that does not exist yet.
    return references === table ? undefined : context.ids[references]?.[0];
  }
  // Without a foreign key a uuid is nearly always a person.
  if (type === "uuid") return context.ids.user?.[0];
  if (hasDefault) return undefined;
  if (type === "text" || type === "character varying") {
    return textFor(column, context);
  }
  if (type === "text[]") return `{"${context.marker}"}`;
  if (type === "jsonb") return JSON.stringify({ note: context.marker });
  if (!notNull) return undefined;
  if (["integer", "numeric", "double precision"].includes(type)) return "1";
  if (type === "boolean") return "false";
  if (type === "date" || type.startsWith("timestamp")) {
    return new Date().toISOString();
  }
  throw new Error(`No test value for ${table}.${name} of type ${type}`);
}

/** Insert one row and return its primary key. */
async function insert(
  db: Prisma.TransactionClient,
  columns: Column[],
  given: Values,
  context: Context,
): Promise<string> {
  const { table } = columns[0];
  const key = columns.find((column) => column.isPrimary)?.name;
  if (!key) throw new Error(`${table} has no primary key`);
  const unknown = Object.keys(given).filter(
    (name) => !columns.some((column) => column.name === name),
  );
  if (unknown.length > 0) throw new Error(`${table} has no ${unknown}`);

  const filled = columns.flatMap((column) => {
    const value =
      column.name in given ? given[column.name] : valueFor(column, context);
    return value === undefined ? [] : [{ column, value }];
  });
  const names = filled.map(({ column }) => `"${column.name}"`).join(", ");
  const values = filled
    .map(({ column }, i) => `$${i + 1}::text::${column.type}`)
    .join(", ");
  const [row] = await db.$queryRawUnsafe<{ id: string }[]>(
    `INSERT INTO ${qualifiedTable(table)} (${names}) VALUES (${values})
     RETURNING "${key}"::text AS id`,
    ...filled.map(({ value }) => value),
  );
  return row.id;
}

/** Rows that belong to nobody's organization but take part in one's records. */
async function insertOutsiders(
  db: Prisma.TransactionClient,
  catalog: Map<string, Column[]>,
) {
  // None of them carries the organization's marker.
  const context: Context = {
    marker: "platform",
    organizationId: "",
    ids: {},
  };
  const make = (table: string, given: Values) =>
    insert(db, catalog.get(table)!, given, context);
  const organizationId = await make("organizations", { entitlements: null });
  const operatorId = await make("user", {
    organizationId,
    departmentId: null,
  });
  const webhookId = await make("webhooks", {
    organizationId: null,
    isActive: "false",
    events: "{}",
  });
  return { operatorId, webhookId };
}

/** The rows of each table that need more than the generic values. */
function rowsByTable(
  context: Context,
  outside: { operatorId: string; webhookId: string },
): Record<string, () => Values[]> {
  const { marker, ids } = context;
  // Not known yet: each entry reads it when its table is filled.
  const org = () => context.organizationId;
  const id = (table: string, index = 0) => ids[table][index];
  const admin = () => id("user", 0);
  const member = () => id("user", 1);
  // Mixed case: some records keep the address as stored, some in lower case.
  const adminEmail = `Admin.${unique()}.${marker}@Example.test`;
  const audit = (
    userId: string | null,
    organization: string | null,
    entity: string,
    entityId: string,
  ) => ({ userId, organizationId: organization, entity, entityId });
  const delivery = () =>
    JSON.stringify({ organizationId: org(), data: { note: marker } });

  return {
    organizations: () => [{ entitlements: null }],
    user: () => [
      { isadmin: "true", email: adminEmail },
      {},
      { isActive: "false" },
    ],
    asset: () => [{}, {}],
    statusType: () => [{}, {}],
    status_transitions: () => [
      { fromStatusId: id("statusType", 0), toStatusId: id("statusType", 1) },
    ],
    userAssets: () => [{ userid: member() }],
    userHistory: () => [
      { userid: member(), referenceid: id("asset"), referencetable: "asset" },
    ],
    item_requests: () => [
      { entityType: "asset", entityId: id("asset"), userId: member() },
    ],
    approval_requests: () => [
      {
        entityType: "reservation",
        entityId: id("asset_reservations"),
        requesterId: member(),
        approverId: admin(),
      },
    ],
    custom_field_values: () => [{ entityId: id("asset") }],
    kit_items: () => [
      { entityType: "asset_category", entityId: id("assetCategoryType") },
    ],
    asset_events: () => [{ assetId: id("asset"), userId: member() }],
    asset_transfers: () => [
      {
        transferType: "user",
        fromUserId: admin(),
        toUserId: member(),
        fromLocationId: id("location"),
        toLocationId: id("location"),
      },
    ],
    // A member's schedule from before they joined has no organization.
    report_schedules: () => [{}, { userId: member(), organizationId: null }],
    audit_logs: () => [
      audit(member(), null, "asset", id("asset")),
      audit(null, org(), "asset", id("asset")),
      // The billing service, then an operator of another organization.
      audit(null, null, "Organization", org()),
      audit(outside.operatorId, null, "Organization", org()),
      audit(null, null, "user", member()),
    ],
    notification_queue: () => [
      { userId: member(), organizationId: null },
      { userId: null, organizationId: org() },
    ],
    webhook_deliveries: () => [
      { payload: delivery() },
      { webhookId: outside.webhookId, payload: delivery() },
    ],
    verification: () => [
      { identifier: adminEmail },
      { identifier: adminEmail.toLowerCase() },
      { identifier: `set-password:${member()}` },
      { identifier: `reset-password:${unique()}`, value: member() },
    ],
    system_settings: () => [
      {
        settingKey: `sso.token.SECRET-${marker}-${unique()}`,
        settingValue: JSON.stringify({
          userId: member(),
          expiresAt: new Date().toISOString(),
        }),
        settingType: "json",
        category: "sso",
      },
    ],
  };
}

/** `marker` is a short word that the organization's text columns carry. */
export async function fillTenant(
  db: Prisma.TransactionClient,
  marker: string,
): Promise<FilledTenant> {
  const catalog = await readCatalog(db);
  const outsiders = await insertOutsiders(db, catalog);
  const context: Context = { marker, organizationId: "", ids: {} };
  const rows = rowsByTable(context, outsiders);

  for (const table of insertOrder(catalog)) {
    context.ids[table] = [];
    for (const given of rows[table]?.() ?? [{}]) {
      const id = await insert(db, catalog.get(table)!, given, context);
      context.ids[table].push(id);
    }
    if (table === "organizations") {
      context.organizationId = context.ids.organizations[0];
    }
  }

  // Triggers add asset events of their own when a webhook listens for them.
  const events = await db.$queryRawUnsafe<{ id: string }[]>(
    `SELECT id::text AS id FROM ${qualifiedTable("asset_events")}
     WHERE "organizationId" = $1::text::uuid`,
    context.organizationId,
  );
  context.ids.asset_events = events.map((event) => event.id);

  const [adminId, memberId, deactivatedId] = context.ids.user;
  return {
    organizationId: context.organizationId,
    adminId,
    memberId,
    deactivatedId,
    ids: context.ids,
  };
}
