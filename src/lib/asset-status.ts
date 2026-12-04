import type { Prisma } from "@prisma/client";
import { logger } from "@/lib/logger";

// ponytail: statuses are identified by name, not by a kind column. An
// organisation that renames "Available" or "Active" loses the automatic status
// change on check-out and check-in. Upgrade path: a `kind` column on
// statusType that these constants map to.
export const STATUS = {
  inUse: "Active",
  available: "Available",
  pending: "Pending",
} as const;

// ponytail: same name-based ceiling as above; a renamed blocking status no
// longer blocks check-out.
export const DISPOSED_STATUS = "Disposed";
export const ARCHIVED_STATUS = "Archived";

/** Statuses in which an asset must not be handed out. */
export const BLOCKING_STATUSES: readonly string[] = [
  "Retired",
  DISPOSED_STATUS,
  "Lost/Stolen",
  "Out for Repair",
  ARCHIVED_STATUS,
];

/** Statuses that count an asset as removed from the active inventory. */
export const DISPOSAL_STATUSES: readonly string[] = [
  DISPOSED_STATUS,
  ARCHIVED_STATUS,
];

const normalise = (name: string): string => name.trim().toLowerCase();

const BLOCKING_LOOKUP = new Set(BLOCKING_STATUSES.map(normalise));

export function isBlockingStatus(name: string | null | undefined): boolean {
  if (!name) return false;
  return BLOCKING_LOOKUP.has(normalise(name));
}

/**
 * Resolves a status id by name (case-insensitive) inside one organisation.
 * Returns null when the organisation has no such status.
 */
export async function findStatusId(
  tx: Prisma.TransactionClient,
  organizationId: string | null,
  name: string,
): Promise<string | null> {
  const status = await tx.statusType.findFirst({
    where: {
      statustypename: { equals: name, mode: "insensitive" },
      organizationId,
    },
    select: { statustypeid: true },
  });
  if (!status) {
    // The caller carries on without the status change; tell the admin why.
    logger.warn("Status not found, asset status left unchanged", {
      organizationId,
      statusName: name,
    });
  }
  return status?.statustypeid ?? null;
}
