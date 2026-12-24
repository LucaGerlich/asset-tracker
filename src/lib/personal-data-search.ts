/** Reads the rows of the personal-data tables. */
import type { Prisma, PrismaClient } from "@prisma/client";
import type { PersonalTable, PersonalTableScope } from "@/lib/personal-data";
import type { PersonMatcher } from "@/lib/personal-data-text";

export type Row = Record<string, unknown>;
export type Client = Prisma.TransactionClient | PrismaClient;

interface Delegate {
  findMany: (args: Row) => Promise<Row[]>;
  updateMany: (args: Row) => Promise<unknown>;
}

/** Rows read at a time from tables that cannot be filtered in the database. */
const BATCH = 500;

export function delegateOf(client: Client, table: PersonalTable): Delegate {
  const name = table.model.charAt(0).toLowerCase() + table.model.slice(1);
  return (client as unknown as Record<string, Delegate>)[name];
}

export const idOf = (table: PersonalTable) => table.id ?? "id";

export interface Mention {
  row: Row;
  /** The condition the row was found under, to repeat in a write. */
  where: Row;
  /** The text columns that name the person. */
  columns: string[];
  /** What the row was searched with. */
  matcher: PersonMatcher;
}

/** Every row of one table whose free text names the person. */
export async function findMentions(
  client: Client,
  table: PersonalTable,
  scope: PersonalTableScope,
  matcher: PersonMatcher,
  addressOnly: PersonMatcher,
): Promise<Mention[]> {
  const text = table.text ?? [];
  if (text.length === 0) return [];

  const searches: [Row, PersonMatcher][] = [[table.scope(scope), matcher]];
  if (table.unowned) searches.push([table.unowned(scope), addressOnly]);

  const found: Mention[] = [];
  for (const [where, match] of searches) {
    const needles = [...match.addresses, ...match.names];
    if (needles.length === 0) continue;
    // JSON values cannot be searched with `contains`: read them all.
    const filter = table.json?.length
      ? where
      : {
          AND: [
            where,
            {
              OR: text.flatMap((column) =>
                needles.map((needle) => ({
                  [column]: { contains: needle, mode: "insensitive" },
                })),
              ),
            },
          ],
        };

    const id = idOf(table);
    let after: unknown;
    for (;;) {
      const rows = await delegateOf(client, table).findMany({
        where: after ? { AND: [filter, { [id]: { gt: after } }] } : filter,
        select: Object.fromEntries(
          [id, ...text].map((column) => [column, true]),
        ),
        orderBy: { [id]: "asc" },
        take: BATCH,
      });
      for (const row of rows) {
        const columns = text.filter((column) => match.mentions(row[column]));
        if (columns.length > 0)
          found.push({ row, where, columns, matcher: match });
      }
      if (rows.length < BATCH) break;
      after = rows[rows.length - 1][id];
    }
  }
  return found;
}
