import type { AssetCheckout, Prisma, userAssets } from "@prisma/client";
import { ACTIVE_CHECKOUT_STATUSES } from "@/lib/asset-checkout";
import { findStatusId, isBlockingStatus, STATUS } from "@/lib/asset-status";
import { lockItem } from "@/lib/item-lock";

type Tx = Prisma.TransactionClient;

export type CheckoutTarget =
  | { type: "user"; userId: string }
  | { type: "location"; locationId: string }
  | { type: "asset"; assetId: string };

export type CheckOutRefusal =
  | "not_found"
  | "blocked_status"
  | "inactive_user"
  | "foreign_user"
  | "already_assigned"
  | "reserved";

export type CheckOutResult =
  | {
      ok: true;
      checkout: AssetCheckout;
      assignment: userAssets | null;
      /** True when the asset was already checked out to the same user. */
      idempotent: boolean;
      statusChanged: boolean;
    }
  | { ok: false; reason: CheckOutRefusal; message: string };

export type CheckInResult =
  | {
      ok: true;
      /** The checkout that was closed when `checkoutId` was given. */
      checkout: AssetCheckout | null;
      closedCheckouts: number;
      removedAssignments: number;
      /** Open approved or return_pending requests that were closed. */
      closedRequests: number;
      statusChanged: boolean;
    }
  | { ok: false; reason: "not_found"; message: string };

export interface CheckOutInput {
  assetId: string;
  organizationId: string | null;
  actorId: string;
  target: CheckoutTarget;
  expectedReturn?: Date | null;
  notes?: string | null;
}

export interface CheckInInput {
  assetId: string;
  organizationId: string | null;
  /** Close exactly this checkout (compare-and-set; throws P2025 if not active). */
  checkoutId?: string;
  /** Only remove this user's assignment and close this user's checkouts. */
  userId?: string;
}

export const REFUSAL_MESSAGES: Record<CheckOutRefusal, string> = {
  not_found: "Asset not found",
  blocked_status: "Asset is not available for check-out in its current status",
  inactive_user: "Target user is deactivated",
  foreign_user: "Target user not found",
  already_assigned: "Asset is already checked out or assigned",
  reserved: "Asset is reserved by another user for today",
};

function refuse(reason: CheckOutRefusal, message?: string): CheckOutResult {
  return { ok: false, reason, message: message ?? REFUSAL_MESSAGES[reason] };
}

function todayBounds(): { start: Date; end: Date } {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  return { start, end };
}

/**
 * Hands an asset out: lock, checks, checkout record, assignment and status.
 * Must run inside the caller's transaction. Refusals are returned, not thrown,
 * so a batch can carry on with the next asset.
 */
export async function checkOutAsset(
  tx: Tx,
  input: CheckOutInput,
): Promise<CheckOutResult> {
  const { assetId, organizationId, actorId, target } = input;

  if (!(await lockItem(tx, "asset", assetId, organizationId))) {
    return refuse("not_found");
  }

  const asset = await tx.asset.findFirst({
    where: { assetid: assetId, organizationId },
    select: { statusType: { select: { statustypename: true } } },
  });
  if (!asset) return refuse("not_found");
  if (isBlockingStatus(asset.statusType?.statustypename)) {
    return refuse("blocked_status");
  }

  const targetUserId = target.type === "user" ? target.userId : null;
  if (targetUserId) {
    const user = await tx.user.findFirst({
      where: { userid: targetUserId, organizationId },
      select: { isActive: true },
    });
    if (!user) return refuse("foreign_user");
    if (!user.isActive) return refuse("inactive_user");
  }

  const activeCheckout = await tx.assetCheckout.findFirst({
    where: { assetId, status: { in: ACTIVE_CHECKOUT_STATUSES } },
  });
  const heldElsewhere =
    activeCheckout !== null &&
    !(targetUserId !== null && activeCheckout.checkedOutTo === targetUserId);
  if (heldElsewhere) {
    return refuse("already_assigned", "Asset is already checked out");
  }

  const existingAssignment = await tx.userAssets.findFirst({
    where: { assetid: assetId },
  });
  if (
    existingAssignment &&
    (targetUserId === null || existingAssignment.userid !== targetUserId)
  ) {
    return refuse(
      "already_assigned",
      "Asset is already assigned to another user",
    );
  }

  const { start, end } = todayBounds();
  const reservation = await tx.assetReservation.findFirst({
    where: {
      assetId,
      status: "approved",
      startDate: { lt: end },
      endDate: { gte: start },
      ...(targetUserId ? { userId: { not: targetUserId } } : {}),
    },
    select: { id: true },
  });
  if (reservation) return refuse("reserved");

  const checkout =
    activeCheckout ??
    (await tx.assetCheckout.create({
      data: {
        assetId,
        checkedOutToType: target.type,
        checkedOutTo: target.type === "user" ? target.userId : null,
        checkedOutToLocationId:
          target.type === "location" ? target.locationId : null,
        checkedOutToAssetId: target.type === "asset" ? target.assetId : null,
        checkedOutBy: actorId,
        expectedReturn: input.expectedReturn ?? null,
        notes: input.notes || null,
        status: "checked_out",
      },
    }));

  let assignment: userAssets | null = existingAssignment;
  if (targetUserId && !assignment) {
    assignment = await tx.userAssets.create({
      data: {
        assetid: assetId,
        userid: targetUserId,
        creation_date: new Date(),
      },
    });
  }

  const inUseId = await findStatusId(tx, organizationId, STATUS.inUse);
  if (inUseId) {
    await tx.asset.update({
      where: { assetid: assetId },
      data: { statustypeid: inUseId },
    });
  }

  return {
    ok: true,
    checkout,
    assignment,
    idempotent: activeCheckout !== null && existingAssignment !== null,
    statusChanged: inUseId !== null,
  };
}

/**
 * Takes an asset back: closes the checkout record, removes the assignment
 * (a missing one is fine) and sets the asset available again.
 */
export async function checkInAsset(
  tx: Tx,
  input: CheckInInput,
): Promise<CheckInResult> {
  const { assetId, organizationId, checkoutId, userId } = input;

  if (!(await lockItem(tx, "asset", assetId, organizationId))) {
    return {
      ok: false,
      reason: "not_found",
      message: REFUSAL_MESSAGES.not_found,
    };
  }

  const returnDate = new Date();
  let checkout: AssetCheckout | null = null;
  let closedCheckouts = 0;
  if (checkoutId) {
    checkout = await tx.assetCheckout.update({
      where: {
        id: checkoutId,
        assetId,
        status: { in: ACTIVE_CHECKOUT_STATUSES },
      },
      data: { returnDate, status: "returned" },
    });
    closedCheckouts = 1;
  } else {
    const closed = await tx.assetCheckout.updateMany({
      where: {
        assetId,
        status: { in: ACTIVE_CHECKOUT_STATUSES },
        ...(userId ? { checkedOutTo: userId } : {}),
      },
      data: { returnDate, status: "returned" },
    });
    closedCheckouts = closed.count;
  }

  const removed = await tx.userAssets.deleteMany({
    where: { assetid: assetId, ...(userId ? { userid: userId } : {}) },
  });

  // The holder's request rows end with the hand-over, so a new approval on the
  // asset does not collide with a stale approved row.
  const closedRequests = await tx.itemRequest.updateMany({
    where: {
      entityType: "asset",
      entityId: assetId,
      status: { in: ["approved", "return_pending"] },
      ...(userId ? { userId } : {}),
    },
    data: { status: "returned", returnedAt: returnDate, updatedAt: returnDate },
  });

  // Someone else still holds the asset (partial unassign): leave its status.
  const stillHeld = userId
    ? (await tx.userAssets.findFirst({
        where: { assetid: assetId },
        select: { userassetsid: true },
      })) !== null
    : false;

  // A retired, lost or in-repair asset keeps that status when it comes back.
  const current = stillHeld
    ? null
    : await tx.asset.findFirst({
        where: { assetid: assetId, organizationId },
        select: { statusType: { select: { statustypename: true } } },
      });
  const keepStatus = isBlockingStatus(current?.statusType?.statustypename);

  let statusChanged = false;
  if (!stillHeld && !keepStatus) {
    const availableId = await findStatusId(
      tx,
      organizationId,
      STATUS.available,
    );
    if (availableId) {
      await tx.asset.update({
        where: { assetid: assetId },
        data: { statustypeid: availableId },
      });
      statusChanged = true;
    }
  }

  return {
    ok: true,
    checkout,
    closedCheckouts,
    removedAssignments: removed.count,
    closedRequests: closedRequests.count,
    statusChanged,
  };
}

/** HTTP status for a refused check-out: missing asset is 404, the rest 409. */
export function refusalStatus(reason: CheckOutRefusal): 404 | 409 {
  return reason === "not_found" ? 404 : 409;
}

/** Builds the target of a validated checkout request body. */
export function toCheckoutTarget(input: {
  type: CheckoutTarget["type"];
  userId?: string | null;
  locationId?: string | null;
  assetId?: string | null;
}): CheckoutTarget {
  if (input.type === "user" && input.userId) {
    return { type: "user", userId: input.userId };
  }
  if (input.type === "location" && input.locationId) {
    return { type: "location", locationId: input.locationId };
  }
  if (input.type === "asset" && input.assetId) {
    return { type: "asset", assetId: input.assetId };
  }
  throw new Error(`Missing target id for checkout type ${input.type}`);
}
