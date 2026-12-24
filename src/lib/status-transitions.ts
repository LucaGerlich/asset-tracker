import type { Prisma } from "@prisma/client";

/**
 * `status_transitions` has no organizationId of its own; it links two
 * statusType rows, and those carry one. A transition belongs to an
 * organization only when BOTH of its statuses do, so every read, count and
 * delete goes through this filter.
 */
export function transitionsOfOrganization(
  organizationId: string,
): Prisma.status_transitionsWhereInput {
  return {
    fromStatus: { organizationId },
    toStatus: { organizationId },
  };
}

export const TRANSITION_NOT_ALLOWED_MESSAGE =
  "This status transition is not allowed";

/**
 * Whether the organization's status workflow lets an asset move from one status
 * to another. Every way a person or a rule changes a status asks here; the
 * automatic changes of check-out, check-in and requests do not. Without any
 * configured transition everything is allowed, and so is keeping the status or
 * giving an asset its first one.
 */
export async function isStatusChangeAllowed(
  db: Pick<Prisma.TransactionClient, "status_transitions">,
  organizationId: string | null | undefined,
  fromStatusId: string | null | undefined,
  toStatusId: string | null,
): Promise<boolean> {
  if (!organizationId || !fromStatusId || fromStatusId === toStatusId) {
    return true;
  }
  const own = transitionsOfOrganization(organizationId);
  if ((await db.status_transitions.count({ where: own })) === 0) return true;
  if (!toStatusId) return false;
  const allowed = await db.status_transitions.findFirst({
    where: { ...own, fromStatusId, toStatusId },
    select: { id: true },
  });
  return allowed !== null;
}
