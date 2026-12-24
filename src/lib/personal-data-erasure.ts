/** Removes or redacts a person in every table that holds data about them. */
import { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { PERSONAL_TABLES, type PersonalTable } from "@/lib/personal-data";
import {
  BATCH,
  delegateOf,
  findMentions,
  hasNamesake,
  idOf,
  rereadMentions,
  type Subject,
} from "@/lib/personal-data-search";
import type { Person } from "@/lib/personal-data-text";

/** Detail keys of audit entries that hold what somebody typed about a person. */
const AUDIT_PII_FIELDS = [
  "email",
  "firstname",
  "lastname",
  "username",
  // The sign-in names a directory or identity provider sends.
  "userName",
  "nameID",
  "name",
  "fullName",
  "phone",
  "address",
  // The free-text note of a status change.
  "comment",
];

function redactAuditDetails(details: string | null): string | null {
  if (!details) return null;
  try {
    const parsed = JSON.parse(details);
    for (const target of [parsed, parsed.changes]) {
      if (!target || typeof target !== "object") continue;
      for (const field of AUDIT_PII_FIELDS) {
        if (field in target) target[field] = "[REDACTED]";
      }
    }
    return JSON.stringify(parsed);
  } catch {
    return "[REDACTED]";
  }
}

export interface ErasureTarget extends Person {
  userId: string;
  organizationId: string;
}

/** Entries the person wrote, or that are about their account. */
async function redactAuditEntries(
  tx: Prisma.TransactionClient,
  userId: string,
) {
  const about = { entity: "user", entityId: userId };
  // Somebody else's address and device stay on the entries they wrote.
  await tx.audit_logs.updateMany({
    where: { OR: [{ userId }, { ...about, userId: null }] },
    data: { userAgent: null, ipAddress: null },
  });
  const entries = await tx.audit_logs.findMany({
    where: { OR: [{ userId }, about], details: { not: null } },
    select: { id: true, details: true },
  });
  for (const entry of entries) {
    const details = redactAuditDetails(entry.details);
    if (details === entry.details) continue;
    await tx.audit_logs.update({ where: { id: entry.id }, data: { details } });
  }
}

export interface FoundMentions {
  subject: Subject;
  tables: { table: PersonalTable; ids: unknown[] }[];
}

/**
 * Searches every table for free text that names the person. Reading large
 * tables takes a while, so this runs before the erasure transaction, which then
 * reads only the rows found here again.
 */
export async function findErasureMentions(
  target: ErasureTarget,
): Promise<FoundMentions> {
  const subject = {
    ...target,
    namesake: await hasNamesake(prisma, target),
  };
  const tables: FoundMentions["tables"] = [];
  for (const table of PERSONAL_TABLES) {
    const found = await findMentions(prisma, table, subject, subject);
    if (found.length === 0) continue;
    tables.push({ table, ids: found.map(({ row }) => row[idOf(table)]) });
  }
  return { subject, tables };
}

/** Run inside the erasure transaction, before the account row loses its name. */
export async function erasePersonalData(
  tx: Prisma.TransactionClient,
  { subject, tables }: FoundMentions,
): Promise<void> {
  const { userId, organizationId, email } = subject;
  const own = { where: { userId } };
  const sameAddress = email
    ? { equals: email, mode: "insensitive" as const }
    : null;

  // Records that only serve the account.
  await tx.user_preferences.deleteMany(own);
  await tx.notification_preferences.deleteMany(own);
  await tx.saved_filters.deleteMany(own);
  await tx.dashboardWidget.deleteMany(own);
  await tx.reportSchedule.deleteMany(own);
  await tx.custom_field_values.deleteMany({
    where: {
      entityId: userId,
      custom_field_definitions: { organizationId },
    },
  });
  await tx.notification_queue.deleteMany({
    where: {
      OR: [
        { userId },
        ...(sameAddress
          ? [
              { recipient: sameAddress, user: { organizationId } },
              { recipient: sameAddress, userId: null, organizationId },
            ]
          : []),
      ],
    },
  });

  if (sameAddress) {
    // A pending invitation would create the account again.
    await tx.teamInvitation.deleteMany({
      where: { organizationId, email: sameAddress },
    });
    await tx.licence.updateMany({
      where: { organizationId, licensedtoemail: sameAddress },
      data: { licensedtoemail: null },
    });
    await tx.supplier.updateMany({
      where: { organizationId, email: sameAddress },
      data: {
        email: null,
        firstname: null,
        lastname: null,
        salutation: null,
        phonenumber: null,
      },
    });
  }

  await tx.eulaAcceptance.updateMany({
    where: { userId },
    data: { signatureData: null, ipAddress: null, userAgent: null },
  });

  await redactAuditEntries(tx, userId);

  // Whatever names the person in free text.
  const scope = { organizationId, userId };
  for (const { table, ids } of tables) {
    for (let start = 0; start < ids.length; start += BATCH) {
      const mentions = await rereadMentions(
        tx,
        table,
        scope,
        subject,
        ids.slice(start, start + BATCH),
      );
      for (const { row, columns, matcher } of mentions) {
        await delegateOf(tx, table).updateMany({
          where: {
            AND: [table.scope(scope), { [idOf(table)]: row[idOf(table)] }],
          },
          data: Object.fromEntries(
            columns.map((column) => [column, matcher.redact(row[column])]),
          ),
        });
      }
    }
  }
}
