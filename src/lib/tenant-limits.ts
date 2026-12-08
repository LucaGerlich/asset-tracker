import { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { getOrganizationContext } from "@/lib/organization-context";
import { isCloudMode } from "@/lib/deployment-mode";
import { effectiveLimit } from "@/lib/effective-limit";
import { LimitError } from "@/lib/errors";

/**
 * The org to check: an explicit `organizationId` wins (callers acting for an
 * org other than the session's, e.g. accepting an invitation), otherwise the
 * org of the current session.
 */
async function resolveOrgId(
  organizationId?: string,
): Promise<string | undefined> {
  if (organizationId) return organizationId;
  const ctx = await getOrganizationContext();
  return ctx?.organization?.id;
}

export async function checkAssetLimit(organizationId?: string): Promise<{
  allowed: boolean;
  current: number;
  max: number;
}> {
  const unlimited = { allowed: true, current: 0, max: -1 };
  // Outside cloud mode the policy decides; no organization lookup is needed.
  if (!isCloudMode() && effectiveLimit("assets", null) === null) {
    return unlimited;
  }

  const orgId = await resolveOrgId(organizationId);
  if (!orgId) return unlimited;

  const org = await prisma.organization.findUnique({
    where: { id: orgId },
    select: { maxAssets: true },
  });
  const max = org ? effectiveLimit("assets", org.maxAssets) : null;
  if (max === null) return unlimited;

  const count = await prisma.asset.count({ where: { organizationId: orgId } });
  return { allowed: count < max, current: count, max };
}

export async function checkUserLimit(organizationId?: string): Promise<{
  allowed: boolean;
  current: number;
  max: number;
}> {
  const unlimited = { allowed: true, current: 0, max: -1 };
  if (!isCloudMode() && effectiveLimit("users", null) === null) {
    return unlimited;
  }

  const orgId = await resolveOrgId(organizationId);
  if (!orgId) return unlimited;

  const org = await prisma.organization.findUnique({
    where: { id: orgId },
    select: { maxUsers: true },
  });
  const max = org ? effectiveLimit("users", org.maxUsers) : null;
  if (max === null) return unlimited;

  // Deactivated users do not use a seat.
  const count = await prisma.user.count({
    where: { organizationId: orgId, isActive: true },
  });
  return { allowed: count < max, current: count, max };
}

export class SeatConflictError extends Error {
  constructor() {
    super("Another user change happened at the same time. Please try again.");
    this.name = "SeatConflictError";
  }
}

/**
 * Throws LimitError when activating one more user would exceed the limit.
 * Call it inside the transaction that writes the reactivation, so the count and
 * the write are one unit (see withReactivationSeat).
 */
export async function assertSeatForReactivation(
  tx: Prisma.TransactionClient,
  organizationId: string | null | undefined,
  userId: string,
): Promise<void> {
  if (!organizationId) return;
  if (!isCloudMode() && effectiveLimit("users", null) === null) return;

  const org = await tx.organization.findUnique({
    where: { id: organizationId },
    select: { maxUsers: true },
  });
  const max = org ? effectiveLimit("users", org.maxUsers) : null;
  if (max === null) return;

  const current = await tx.user.count({
    where: {
      organizationId,
      isActive: true,
      userid: { not: userId },
    },
  });
  if (current >= max) throw new LimitError("users", max);
}

/**
 * Runs `write` in a Serializable transaction after the seat check, so two
 * concurrent reactivations cannot both take the last seat. A serialization
 * failure (P2034) becomes SeatConflictError.
 */
export async function withReactivationSeat<T>(
  organizationId: string | null | undefined,
  userId: string,
  write: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  try {
    return await prisma.$transaction(
      async (tx) => {
        await assertSeatForReactivation(tx, organizationId, userId);
        return write(tx);
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2034"
    ) {
      throw new SeatConflictError();
    }
    throw error;
  }
}
