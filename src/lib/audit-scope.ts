import type { Prisma } from "@prisma/client";

/**
 * The audit entries of an organization: those its accounts wrote, and those
 * without an author that were written for it. Without an organization it
 * matches nothing.
 */
export function auditScope(
  organizationId: string | null | undefined,
): Prisma.audit_logsWhereInput {
  if (!organizationId) return { id: { in: [] } };
  return {
    OR: [{ user: { organizationId } }, { userId: null, organizationId }],
  };
}

/**
 * The entries an organization gets to see. Older entries without an author that
 * name no organization count through the account they are about. What somebody
 * from outside wrote about it stays out: it carries their id and address.
 */
export function visibleAuditScope(
  organizationId: string | null | undefined,
  memberIds: string[],
): Prisma.audit_logsWhereInput {
  const scope = auditScope(organizationId);
  if (!organizationId || memberIds.length === 0) return scope;
  return {
    OR: [
      scope,
      {
        userId: null,
        organizationId: null,
        entity: "user",
        entityId: { in: memberIds },
      },
    ],
  };
}
