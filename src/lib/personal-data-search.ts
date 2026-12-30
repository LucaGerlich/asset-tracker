/** Reads the rows of the personal-data tables. */
import type { Prisma, PrismaClient } from "@prisma/client";
import { qualifiedTable } from "@/lib/db-schema";
import type { PersonalTable, PersonalTableScope } from "@/lib/personal-data";
import {
  personMatcher,
  type Person,
  type PersonMatcher,
} from "@/lib/personal-data-text";

export type Row = Record<string, unknown>;
export type Client = Prisma.TransactionClient | PrismaClient;

interface Delegate {
  findMany: (args: Row) => Promise<Row[]>;
  updateMany: (args: Row) => Promise<unknown>;
}

/** Rows read at a time. */
export const BATCH = 500;

export function delegateOf(client: Client, table: PersonalTable): Delegate {
  const name = table.model.charAt(0).toLowerCase() + table.model.slice(1);
  return (client as unknown as Record<string, Delegate>)[name];
}

export const idOf = (table: PersonalTable) => table.id ?? "id";

export interface Subject extends Person {
  userId: string;
  organizationId: string;
  /** Another person of the organization has a name that holds this one. */
  namesake: boolean;
}

export async function hasNamesake(
  client: Client,
  person: Omit<Subject, "namesake">,
): Promise<boolean> {
  const others = await client.user.findMany({
    where: {
      organizationId: person.organizationId,
      userid: { not: person.userId },
    },
    select: { firstname: true, lastname: true },
  });
  // The same whole-word match as in free text, so "Mary Ann Lee" counts for
  // "Ann Lee".
  const name = personMatcher({ ...person, email: null });
  return others.some(({ firstname, lastname }) =>
    name.mentions([`${firstname} ${lastname}`, `${lastname}, ${firstname}`]),
  );
}

export interface Mention {
  row: Row;
  /** The text columns that name the person. */
  columns: string[];
  /** What the row was searched with. */
  matcher: PersonMatcher;
}

/**
 * Rows tied to the person by id are matched by name too. Elsewhere the name of
 * a person with a namesake could mean either of them.
 */
function matcherFor(table: PersonalTable, subject: Subject) {
  const options = { includeUsername: table.usernames };
  const tied = personMatcher(subject, options);
  const other = subject.namesake
    ? personMatcher(subject, { ...options, includeName: false })
    : tied;
  return {
    needles: tied.needles,
    of: (row: Row) =>
      table.refs?.some((column) => row[column] === subject.userId)
        ? tied
        : other,
  };
}

/** The rows among `rows` whose text names the person. */
function mentionsIn(
  rows: Row[],
  columns: string[],
  matching: ReturnType<typeof matcherFor>,
): Mention[] {
  return rows.flatMap((row) => {
    const matcher = matching.of(row);
    const named = columns.filter((column) => matcher.mentions(row[column]));
    return named.length > 0 ? [{ row, columns: named, matcher }] : [];
  });
}

const selectOf = (table: PersonalTable, columns: string[]) =>
  Object.fromEntries(
    [idOf(table), ...(table.refs ?? []), ...columns].map((column) => [
      column,
      true,
    ]),
  );

const likePattern = (needle: string) =>
  `%${needle.replace(/[\\%_]/g, "\\$&")}%`;

/**
 * Ids of the rows whose JSON holds one of the needles. Prisma cannot search
 * inside JSON values or lists, so the database compares their text. The names
 * in the statement come from the list of tables, never from a request.
 */
async function jsonMatches(
  client: Client,
  table: PersonalTable,
  columns: string[],
  needles: string[],
  after: string | null,
): Promise<string[]> {
  const matches = columns
    .map((column) => `"${column}"::text ILIKE ANY($1::text[])`)
    .join(" OR ");
  const rows = await client.$queryRawUnsafe<{ id: string }[]>(
    `SELECT "${idOf(table)}"::text AS id FROM ${qualifiedTable(table.dbName)}
     WHERE ($2::uuid IS NULL OR "${idOf(table)}" > $2::uuid) AND (${matches})
     ORDER BY "${idOf(table)}" LIMIT ${BATCH}`,
    needles.map(likePattern),
    after,
  );
  return rows.map((row) => row.id);
}

/** Every row of one table whose free text, in `columns`, names the person. */
export async function findMentions(
  client: Client,
  table: PersonalTable,
  scope: PersonalTableScope,
  subject: Subject,
  columns: string[] = table.text ?? [],
): Promise<Mention[]> {
  const matching = matcherFor(table, subject);
  const { needles } = matching;
  if (columns.length === 0 || needles.length === 0) return [];

  const id = idOf(table);
  const where = table.scope(scope);
  const select = selectOf(table, columns);
  const found: Mention[] = [];

  if (table.json) {
    let after: string | null = null;
    for (;;) {
      const ids: string[] = await jsonMatches(
        client,
        table,
        columns,
        needles,
        after,
      );
      if (ids.length > 0) {
        const rows = await delegateOf(client, table).findMany({
          where: { AND: [where, { [id]: { in: ids } }] },
          select,
        });
        found.push(...mentionsIn(rows, columns, matching));
      }
      if (ids.length < BATCH) return found;
      after = ids[ids.length - 1];
    }
  }

  const filter = {
    AND: [
      where,
      {
        OR: columns.flatMap((column) =>
          needles.map((needle) => ({
            [column]: { contains: needle, mode: "insensitive" },
          })),
        ),
      },
    ],
  };
  let after: unknown;
  for (;;) {
    const rows = await delegateOf(client, table).findMany({
      where: after ? { AND: [filter, { [id]: { gt: after } }] } : filter,
      select,
      orderBy: { [id]: "asc" },
      take: BATCH,
    });
    found.push(...mentionsIn(rows, columns, matching));
    if (rows.length < BATCH) return found;
    after = rows[rows.length - 1][id];
  }
}

/** The mentions among the rows with these ids, as they are now. */
export async function rereadMentions(
  client: Client,
  table: PersonalTable,
  scope: PersonalTableScope,
  subject: Subject,
  ids: unknown[],
): Promise<Mention[]> {
  const columns = table.text ?? [];
  const rows = await delegateOf(client, table).findMany({
    where: { AND: [table.scope(scope), { [idOf(table)]: { in: ids } }] },
    select: selectOf(table, columns),
  });
  return mentionsIn(rows, columns, matcherFor(table, subject));
}
