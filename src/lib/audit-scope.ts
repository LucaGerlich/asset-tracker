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
