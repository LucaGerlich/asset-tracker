/** Collects everything the database holds about a person. */
import prisma from "@/lib/prisma";
import { PERSONAL_TABLES, type PersonalTable } from "@/lib/personal-data";
import {
  delegateOf,
  findMentions,
  idOf,
  type Row,
} from "@/lib/personal-data-search";
import { personMatcher, type Person } from "@/lib/personal-data-text";

const ADDRESS = /[^\s"'<>,;:()[\]{}=\\]+@[^\s"'<>,;:()[\]{}=\\]+\.\p{L}{2,}/gu;

export interface ExportSubject extends Person {
  userId: string;
  /** Without one, only the rows carrying the person's id are collected. */
  organizationId: string | null;
}

function withoutSecrets(table: PersonalTable, row: Row, userId: string): Row {
  const hidden = new Set(table.secret ?? []);
  // The network address and device on an entry belong to whoever wrote it.
  if (table.model === "audit_logs" && row.userId !== userId) {
    hidden.add("ipAddress").add("userAgent");
  }
  return Object.fromEntries(
    Object.entries(row).filter(([column]) => !hidden.has(column)),
  );
}

/** The rows that carry the person's id or address. */
async function ownRows(table: PersonalTable, subject: ExportSubject) {
  const { userId, organizationId, email } = subject;
  const conditions: Row[] = (table.refs ?? []).map((column) => ({
    [column]: userId,
  }));
  if (email && organizationId) {
    for (const column of table.emails ?? []) {
      conditions.push({
        AND: [
          table.scope({ organizationId, userId }),
          { [column]: { equals: email, mode: "insensitive" } },
        ],
      });
    }
  }
  if (conditions.length === 0) return [];
  return delegateOf(prisma, table).findMany({
    where: { OR: conditions },
    ...(table.include ? { include: table.include } : {}),
  });
}

/**
 * Other people appear by name only: their addresses in free text are removed,
 * and secrets never leave the database.
 */
export async function collectPersonalData(subject: ExportSubject) {
  const { userId, organizationId, email } = subject;
  const namesakes = await prisma.user.count({
    where: {
      organizationId,
      userid: { not: userId },
      firstname: { equals: subject.firstname, mode: "insensitive" },
      lastname: { equals: subject.lastname, mode: "insensitive" },
    },
  });
  const matcher = personMatcher(subject, { includeName: namesakes === 0 });
  const addressOnly = personMatcher(subject, { includeName: false });
  const records: Record<string, Row[]> = {};
  const mentions: { in: string; id: unknown; text: Row }[] = [];
  for (const table of PERSONAL_TABLES) {
    // The account itself is the data subject the route describes.
    if (table.model === "user") continue;
    const rows = await ownRows(table, subject);
    records[table.key] = rows.map((row) => withoutSecrets(table, row, userId));

    const listed = new Set(rows.map((row) => row[idOf(table)]));
    if (!organizationId) continue;
    const found = await findMentions(
      prisma,
      table,
      { organizationId, userId },
      matcher,
      addressOnly,
    );
    for (const { row, columns, matcher: match } of found) {
      const id = row[idOf(table)];
      if (listed.has(id)) continue;
      mentions.push({
        in: table.key,
        id,
        // A list, such as the errors of a sync run, has lines about others.
        text: Object.fromEntries(
          columns.map((c) => {
            const value = row[c];
            return [
              c,
              Array.isArray(value) ? value.filter(match.mentions) : value,
            ];
          }),
        ),
      });
    }
  }

  const own = email?.toLowerCase();
  return JSON.parse(
    JSON.stringify({ ...records, mentions }),
    (_key, value: unknown) =>
      typeof value === "string"
        ? value.replace(ADDRESS, (address) =>
            address.toLowerCase() === own ? address : "[e-mail address]",
          )
        : value,
  ) as Record<string, unknown>;
}
