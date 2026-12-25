import { Prisma } from "@prisma/client";
import { isTransactionConflict } from "@/lib/db-errors";
import { qualifiedTable } from "@/lib/db-schema";
import prisma from "@/lib/prisma";
import { isCloudMode } from "@/lib/deployment-mode";
import { getEffectiveEntitlements } from "@/lib/entitlements";
import type { Entitlements } from "@/lib/entitlements-shared";
import { ForbiddenError, LimitError, type LimitResource } from "@/lib/errors";

/**
 * Per-organization resource limits, read from the organization's effective
 * entitlements (the self-hosted policy outside cloud mode).
 *
 * - `max: null` means unlimited; an unlimited resource runs no count query.
 * - Every function takes the organization explicitly; there is no session
 *   fallback.
 * - Assets count in full; users count only while `isActive`.
 * - Records fit while `current + adding <= max`. An organization over its
 *   limit only loses creation; nothing is removed.
 * - In cloud mode a creation without an organization is refused.
 *
 * Creators use `withCapacity` / `assertCapacity`: they lock the organization
 * row, count and write inside one transaction, so concurrent creations queue
 * up and cannot exceed the limit. The `check*` / `require*` functions are
 * plain reads for fast refusals and for callers that answer in their own
 * format.
 */

export interface LimitResult {
  allowed: boolean;
  /** Current usage. 0 when the limit is unlimited: no count is run then. */
  current: number;
  max: number | null;
}

function limitFor(
  entitlements: Entitlements,
  resource: LimitResource,
): number | null {
  return resource === "assets" ? entitlements.maxAssets : entitlements.maxUsers;
}

type Counter = Pick<Prisma.TransactionClient, "asset" | "user">;

function countUsage(
  client: Counter,
  orgId: string,
  resource: LimitResource,
  excludeUserId?: string,
): Promise<number> {
  return resource === "assets"
    ? client.asset.count({ where: { organizationId: orgId } })
    : client.user.count({
        where: {
          organizationId: orgId,
          isActive: true,
          ...(excludeUserId ? { userid: { not: excludeUserId } } : {}),
        },
      });
}

function organizationRequired(): ForbiddenError {
  return new ForbiddenError(
    "organization_required",
    "An organization is required",
  );
}

async function checkLimit(
  orgId: string | null,
  resource: LimitResource,
  adding: number,
): Promise<LimitResult> {
  if (!orgId) {
    // Cloud mode refuses an organization-less creation; elsewhere the
    // self-hosted policy applies.
    return isCloudMode()
      ? { allowed: false, current: 0, max: 0 }
      : { allowed: true, current: 0, max: null };
  }

  const max = limitFor(await getEffectiveEntitlements(orgId), resource);
  if (max === null) return { allowed: true, current: 0, max: null };

  const current = await countUsage(prisma, orgId, resource);
  return { allowed: current + adding <= max, current, max };
}

/** Whether `adding` more assets fit into the organization's asset limit. */
export function checkAssetLimit(
  orgId: string | null,
  adding = 1,
): Promise<LimitResult> {
  return checkLimit(orgId, "assets", adding);
}

/** Whether `adding` more active users fit into the organization's user limit. */
export function checkUserLimit(
  orgId: string | null,
  adding = 1,
): Promise<LimitResult> {
  return checkLimit(orgId, "users", adding);
}

async function requireCapacity(
  orgId: string | null,
  resource: LimitResource,
  adding: number,
): Promise<void> {
  if (!orgId && isCloudMode()) throw organizationRequired();
  const result = await checkLimit(orgId, resource, adding);
  if (!result.allowed) throw new LimitError(resource, result.max);
}

/**
 * Unlocked read: throws `LimitError` when `adding` more assets do not fit. For
 * fast refusals only; the write itself goes through `withCapacity`.
 */
export function requireAssetCapacity(
  orgId: string | null,
  adding = 1,
): Promise<void> {
  return requireCapacity(orgId, "assets", adding);
}

/** Like `requireAssetCapacity`, for active users. */
export function requireUserCapacity(
  orgId: string | null,
  adding = 1,
): Promise<void> {
  return requireCapacity(orgId, "users", adding);
}

/**
 * How many more records of this kind the organization can take: `null` when
 * unlimited, `0` when full or over the limit.
 */
export async function remainingCapacity(
  orgId: string,
  resource: LimitResource,
): Promise<number | null> {
  const max = limitFor(await getEffectiveEntitlements(orgId), resource);
  if (max === null) return null;

  return Math.max(0, max - (await countUsage(prisma, orgId, resource)));
}

/**
 * Takes a row lock on the organization for the rest of the transaction, so
 * concurrent creators of the same organization queue up.
 *
 * It is a no-op UPDATE rather than SELECT ... FOR UPDATE on purpose: the new
 * row version makes a Serializable transaction (reactivation inside the
 * admin-demotion guard) that waited behind a creator fail with a serialization
 * error (P2034, answered as "try again") instead of counting from a snapshot
 * taken before the creator committed.
 */
export async function lockOrganization(
  tx: Prisma.TransactionClient,
  orgId: string,
): Promise<void> {
  await tx.$executeRaw(
    Prisma.sql`UPDATE ${Prisma.raw(qualifiedTable("organizations"))} SET "id" = "id" WHERE "id" = ${orgId}::uuid`,
  );
}

/**
 * Inside a transaction: locks the organization, counts, and throws
 * `LimitError` when `adding` more records do not fit. The caller writes in the
 * same transaction. Unlimited resources take no lock and run no count, and
 * `adding = 0` only checks that an organization exists.
 */
export async function assertCapacity(
  tx: Prisma.TransactionClient,
  orgId: string | null,
  resource: LimitResource,
  adding = 1,
  excludeUserId?: string,
): Promise<void> {
  if (!orgId) {
    if (isCloudMode()) throw organizationRequired();
    return;
  }
  // Nothing is added (for example an inactive user): no seat is used.
  if (adding === 0) return;

  // Read on the transaction's own connection: a second pool connection per
  // waiting creator would exhaust a small pool under concurrent creations.
  const max = limitFor(await getEffectiveEntitlements(orgId, tx), resource);
  if (max === null) return;

  await lockOrganization(tx, orgId);
  const current = await countUsage(tx, orgId, resource, excludeUserId);
  if (current + adding > max) throw new LimitError(resource, max);
}

/**
 * Runs `write` in a transaction after `assertCapacity`, so the count and the
 * write are one unit under the organization lock.
 */
export function withCapacity<T>(
  orgId: string | null,
  resource: LimitResource,
  write: (tx: Prisma.TransactionClient) => Promise<T>,
  adding = 1,
): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await assertCapacity(tx, orgId, resource, adding);
    return write(tx);
  });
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
  await assertCapacity(tx, organizationId, "users", 1, userId);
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
    if (isTransactionConflict(error)) {
      throw new SeatConflictError();
    }
    throw error;
  }
}
