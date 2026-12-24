/** Removes or redacts a person in every table that holds data about them. */
import { Prisma } from "@prisma/client";
import { PERSONAL_TABLES } from "@/lib/personal-data";
import { delegateOf, findMentions, idOf } from "@/lib/personal-data-search";
import { personMatcher, type Person } from "@/lib/personal-data-text";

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
  const entries = await tx.audit_logs.findMany({
    where: { OR: [{ userId }, { entity: "user", entityId: userId }] },
    select: { id: true, userId: true, details: true },
  });
  for (const entry of entries) {
    // Somebody else's address and device stay on the entries they wrote.
    const ownDevice = entry.userId === userId || entry.userId === null;
    await tx.audit_logs.update({
      where: { id: entry.id },
      data: {
        details: redactAuditDetails(entry.details),
        ...(ownDevice ? { userAgent: null, ipAddress: null } : {}),
      },
    });
  }
}

/** Run inside the erasure transaction, before the account row loses its name. */
export async function erasePersonalData(
  tx: Prisma.TransactionClient,
  target: ErasureTarget,
): Promise<void> {
  const { userId, organizationId, email } = target;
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
      OR: [{ userId }, ...(sameAddress ? [{ recipient: sameAddress }] : [])],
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
  const matcher = personMatcher(target);
  const addressOnly = personMatcher(target, { includeName: false });
  for (const table of PERSONAL_TABLES) {
    const mentions = await findMentions(tx, table, scope, matcher, addressOnly);
    for (const { row, where, columns, matcher } of mentions) {
      await delegateOf(tx, table).updateMany({
        where: { AND: [where, { [idOf(table)]: row[idOf(table)] }] },
        data: Object.fromEntries(
          columns.map((column) => [column, matcher.redact(row[column])]),
        ),
      });
    }
  }
}
