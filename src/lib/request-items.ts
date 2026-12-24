import type { Prisma } from "@prisma/client";
import {
  checkInAsset,
  checkOutAsset,
  refusalStatus,
  REFUSAL_MESSAGES,
  type CheckOutRefusal,
} from "@/lib/asset-assignment";
import { findStatusId, isBlockingStatus, STATUS } from "@/lib/asset-status";
import { invalidateCacheByPrefix } from "@/lib/cache";
import { utcDay } from "@/lib/calendar-days";
import { checkRecipient } from "@/lib/item-recipient";
import { lockItem, type LockableEntity } from "@/lib/item-lock";
import { assignLicenceSeat } from "@/lib/licence-seats";
import type { Permission } from "@/lib/rbac";

type Tx = Prisma.TransactionClient;

export type RequestRefusalStatus = 400 | 403 | 404 | 409;

/** An expected refusal of a request flow: the route turns it into its status. */
export interface RequestRefusal extends Error {
  requestRefusal: true;
  status: RequestRefusalStatus;
}

export function refuse(
  status: RequestRefusalStatus,
  message: string,
): RequestRefusal {
  return Object.assign(new Error(message), {
    requestRefusal: true as const,
    status,
  });
}

export function isRequestRefusal(error: unknown): error is RequestRefusal {
  return (
    error instanceof Error &&
    (error as Partial<RequestRefusal>).requestRefusal === true
  );
}

/**
 * Permission that hands out an item of each type, on top of the approval
 * permission. Accessories and consumables have no assign permission, so their
 * edit permission stands in for it.
 */
export const HAND_OUT_PERMISSIONS: Record<string, Permission> = {
  asset: "asset:assign",
  licence: "license:assign",
  accessory: "accessory:edit",
  consumable: "consumable:edit",
};

const FINISHED_STATUSES = ["returned", "rejected", "cancelled"];

/**
 * Statuses in which a request of this item type no longer counts as open. An
 * approved consumable request is final too: nothing comes back.
 */
export function closedStatuses(entityType: string): string[] {
  return entityType === "consumable"
    ? [...FINISHED_STATUSES, "approved"]
    : FINISHED_STATUSES;
}

/** Whether the person holds the item right now. */
export async function holdsItem(
  db: Tx,
  entityType: string,
  entityId: string,
  userId: string,
): Promise<boolean> {
  switch (entityType) {
    case "asset":
      return Boolean(
        await db.userAssets.findFirst({
          where: { assetid: entityId, userid: userId },
          select: { userassetsid: true },
        }),
      );
    case "accessory":
      return Boolean(
        await db.userAccessoires.findFirst({
          where: { accessorieid: entityId, userid: userId },
          select: { userid: true },
        }),
      );
    case "licence":
      // Held directly (assigned by an administrator) or through a seat.
      return Boolean(
        (await db.licence.findFirst({
          where: { licenceid: entityId, licenceduserid: userId },
          select: { licenceid: true },
        })) ||
        (await db.licenceSeatAssignment.findFirst({
          where: { licenceId: entityId, userId, unassignedAt: null },
          select: { id: true },
        })),
      );
    default:
      return false;
  }
}

/**
 * Closes the person's approved or returning request once the item is back.
 * `checkInAsset` does this for assets.
 */
export async function closeHeldRequests(
  tx: Tx,
  {
    entityType,
    entityId,
    userId,
  }: { entityType: string; entityId: string; userId: string },
): Promise<void> {
  const now = new Date();
  await tx.itemRequest.updateMany({
    where: {
      entityType,
      entityId,
      userId,
      status: { in: ["approved", "return_pending"] },
    },
    data: { status: "returned", returnedAt: now, updatedAt: now },
  });
}

/**
 * Closes approved or returning requests of people who no longer hold the item,
 * for hand-overs that replace a holder rather than take the item back.
 */
export async function closeLostRequests(
  tx: Tx,
  entityType: string,
  entityId: string,
): Promise<void> {
  // A consumable is never held: its approved requests are history.
  if (entityType === "consumable") return;
  const open = await tx.itemRequest.findMany({
    where: {
      entityType,
      entityId,
      status: { in: ["approved", "return_pending"] },
    },
    select: { userId: true },
  });
  for (const { userId } of open) {
    if (!(await holdsItem(tx, entityType, entityId, userId))) {
      await closeHeldRequests(tx, { entityType, entityId, userId });
    }
  }
}

/** Cached lists (src/lib/data.ts) that a request flow changes, per entity type. */
const ITEM_CACHE_KEYS: Record<string, readonly string[]> = {
  asset: ["assets_all", "user_assets_all"],
  accessory: ["user_accessoires_all"],
  consumable: ["consumables_all"],
};

/** Busts the cached lists of an item type after a request flow changed it. */
export async function invalidateItemCaches(entityType: string): Promise<void> {
  for (const key of ITEM_CACHE_KEYS[entityType] ?? []) {
    await invalidateCacheByPrefix(key).catch(() => {});
  }
}

/** Answer to someone whose "may request items" right is off. */
export const MAY_NOT_REQUEST_MESSAGE =
  "You do not have permission to request items. Ask an administrator.";

/** Answer to an approver who is also the requester. */
export const OWN_DECISION_MESSAGE =
  "You cannot decide your own request. Ask another approver.";

/** Message used when a consumable has too little stock for a request. */
export const INSUFFICIENT_STOCK_MESSAGE =
  "Not enough stock to approve this request";

const LOCK_TYPES: Record<string, LockableEntity> = {
  asset: "asset",
  accessory: "accessory",
  consumable: "consumable",
  licence: "licence",
};

/** Row-locks the requested item so concurrent decisions on it queue up. */
export async function lockRequestedItem(
  tx: Tx,
  entityType: string,
  entityId: string,
  organizationId: string | null,
): Promise<void> {
  const lockType = LOCK_TYPES[entityType];
  if (!lockType) throw refuse(400, "Invalid entity type");
  if (!(await lockItem(tx, lockType, entityId, organizationId))) {
    throw refuse(404, "Entity not found");
  }
}

/**
 * Refuses a new request for an item that cannot be requested: blocking status,
 * not requestable (an available item can always be requested, as in the UI) or
 * more consumables than are in stock. Run after `lockRequestedItem`.
 */
export async function assertCanBeRequested(
  tx: Tx,
  entityType: string,
  entityId: string,
  organizationId: string | null,
  quantity: number,
): Promise<void> {
  switch (entityType) {
    case "asset":
    case "accessory": {
      const select = {
        requestable: true,
        statusType: { select: { statustypename: true } },
      } as const;
      const item =
        entityType === "asset"
          ? await tx.asset.findFirst({
              where: { assetid: entityId, organizationId },
              select,
            })
          : await tx.accessories.findFirst({
              where: { accessorieid: entityId, organizationId },
              select,
            });
      if (!item) throw refuse(404, "Entity not found");
      const statusName = item.statusType?.statustypename ?? null;
      if (isBlockingStatus(statusName)) {
        throw refuse(
          409,
          "This item is not available for requests in its current status",
        );
      }
      const available = statusName?.toLowerCase() === "available";
      if (item.requestable !== true && !available) {
        throw refuse(403, "This item cannot be requested");
      }
      return;
    }
    case "licence": {
      const licence = await tx.licence.findFirst({
        where: { licenceid: entityId, organizationId },
        select: { requestable: true },
      });
      if (!licence) throw refuse(404, "Entity not found");
      if (licence.requestable !== true) {
        throw refuse(403, "This item cannot be requested");
      }
      return;
    }
    case "consumable": {
      const consumable = await tx.consumable.findFirst({
        where: { consumableid: entityId, organizationId },
        select: { quantity: true },
      });
      if (!consumable) throw refuse(404, "Entity not found");
      if (consumable.quantity < quantity) {
        throw refuse(409, "Not enough stock for this request");
      }
      return;
    }
    default:
      throw refuse(400, "Invalid entity type");
  }
}

/** Marks an available asset as "Pending" while a request waits for a decision. */
export async function markAssetPending(
  tx: Tx,
  assetId: string,
  organizationId: string | null,
): Promise<void> {
  const asset = await tx.asset.findFirst({
    where: { assetid: assetId, organizationId },
    select: { statusType: { select: { statustypename: true } } },
  });
  // A held asset keeps its status while other people queue for it.
  if (asset?.statusType?.statustypename?.toLowerCase() !== "available") return;
  const pendingId = await findStatusId(tx, organizationId, STATUS.pending);
  if (!pendingId) return;
  await tx.asset.update({
    where: { assetid: assetId },
    data: { statustypeid: pendingId, change_date: new Date() },
  });
}

/**
 * After a rejection or cancellation: an asset that only shows "Pending" because
 * of requests goes back to "Available" once no other request waits for it.
 */
export async function releaseAssetPending(
  tx: Tx,
  assetId: string,
  organizationId: string | null,
): Promise<void> {
  const asset = await tx.asset.findFirst({
    where: { assetid: assetId, organizationId },
    select: { statusType: { select: { statustypename: true } } },
  });
  if (asset?.statusType?.statustypename?.toLowerCase() !== "pending") return;
  const waiting = await tx.itemRequest.count({
    where: { entityType: "asset", entityId: assetId, status: "pending" },
  });
  if (waiting > 0) return;
  const availableId = await findStatusId(tx, organizationId, STATUS.available);
  if (!availableId) return;
  await tx.asset.update({
    where: { assetid: assetId },
    data: { statustypeid: availableId, change_date: new Date() },
  });
}

export interface HandOutInput {
  entityType: string;
  entityId: string;
  userId: string;
  quantity: number;
  organizationId: string | null;
  actorId: string;
}

/** Refuses a recipient who is not an active member of the organization. */
export async function assertRecipient(
  tx: Tx,
  userId: string,
  organizationId: string | null,
): Promise<void> {
  const refusal: CheckOutRefusal | null = await checkRecipient(
    tx,
    userId,
    organizationId,
  );
  if (refusal) {
    throw refuse(refusalStatus(refusal), REFUSAL_MESSAGES[refusal]);
  }
}

/**
 * Hands an approved item to the requester. Run after `lockRequestedItem`.
 * Refusals (held asset, no free quantity or seat) throw a `RequestRefusal`.
 */
export async function handOutItem(tx: Tx, input: HandOutInput): Promise<void> {
  const { entityType, entityId, userId, quantity, organizationId } = input;
  await assertRecipient(tx, userId, organizationId);
  switch (entityType) {
    case "asset": {
      const result = await checkOutAsset(tx, {
        assetId: entityId,
        organizationId,
        actorId: input.actorId,
        target: { type: "user", userId },
      });
      if (result.ok === false) {
        throw refuse(refusalStatus(result.reason), result.message);
      }
      return;
    }
    case "accessory": {
      // Accessories have no quantity: one holder at a time.
      const holder = await tx.userAccessoires.findFirst({
        where: { accessorieid: entityId },
      });
      if (holder && holder.userid !== userId) {
        throw refuse(409, "This accessory is already assigned to someone else");
      }
      if (!holder) {
        await tx.userAccessoires.create({
          data: {
            accessorieid: entityId,
            userid: userId,
            creation_date: new Date(),
          },
        });
      }
      return;
    }
    case "consumable": {
      // The stock guard lives in the WHERE clause so the check and the
      // decrement are one atomic statement.
      const reserved = await tx.consumable.updateMany({
        where: { consumableid: entityId, quantity: { gte: quantity } },
        data: { quantity: { decrement: quantity } },
      });
      if (reserved.count === 0) {
        throw refuse(409, INSUFFICIENT_STOCK_MESSAGE);
      }
      await tx.consumable_checkouts.create({
        data: { consumableId: entityId, userId, quantity },
      });
      return;
    }
    case "licence": {
      const licence = await tx.licence.findFirst({
        where: { licenceid: entityId, organizationId },
        select: { seatCount: true, licenceduserid: true },
      });
      if (!licence) throw refuse(404, "Entity not found");
      const seats = await tx.licenceSeatAssignment.findMany({
        where: { licenceId: entityId, unassignedAt: null },
        select: { userId: true },
      });
      const holderCounted =
        licence.licenceduserid !== null &&
        !seats.some((seat) => seat.userId === licence.licenceduserid);
      const used = seats.length + (holderCounted ? 1 : 0);
      const alreadyHolds =
        licence.licenceduserid === userId ||
        seats.some((seat) => seat.userId === userId);
      if (alreadyHolds) return;
      if (used >= licence.seatCount) {
        throw refuse(409, "No free licence seat for this request");
      }
      await assignLicenceSeat(tx, {
        licenceId: entityId,
        userId,
        assignedBy: input.actorId,
      });
      return;
    }
    default:
      throw refuse(400, "Invalid entity type");
  }
}

export interface TakeBackInput {
  entityType: string;
  entityId: string;
  userId: string;
  organizationId: string | null;
}

/** Takes an item back from the user who held it. A missing assignment is fine. */
export async function takeBackItem(
  tx: Tx,
  input: TakeBackInput,
): Promise<void> {
  const { entityType, entityId, userId, organizationId } = input;
  switch (entityType) {
    case "asset": {
      const result = await checkInAsset(tx, {
        assetId: entityId,
        organizationId,
        userId,
      });
      if (result.ok === false) throw refuse(404, result.message);
      // Someone else may already be waiting: the asset is then "Pending", as
      // it would be had their request come in while it was available.
      const waiting = await tx.itemRequest.count({
        where: { entityType: "asset", entityId, status: "pending" },
      });
      if (waiting > 0) await markAssetPending(tx, entityId, organizationId);
      return;
    }
    case "accessory": {
      await tx.userAccessoires.deleteMany({
        where: { accessorieid: entityId, userid: userId },
      });
      await closeHeldRequests(tx, input);
      return;
    }
    case "licence": {
      await tx.licenceSeatAssignment.updateMany({
        where: { licenceId: entityId, userId, unassignedAt: null },
        data: { unassignedAt: new Date() },
      });
      // Requests approved before seats were used set the holder instead.
      await tx.licence.updateMany({
        where: { licenceid: entityId, licenceduserid: userId },
        data: { licenceduserid: null },
      });
      await closeHeldRequests(tx, input);
      return;
    }
    default:
      // Consumables are consumed, there is nothing to take back.
      return;
  }
}

/**
 * Ends everything a person is still waiting for, when their data is erased:
 * pending requests, and reservations that are pending or still ahead. Approved
 * requests stay, they record what the person holds.
 */
export async function cancelOpenBookings(
  tx: Tx,
  userId: string,
  organizationId: string | null,
): Promise<void> {
  const waiting = await tx.itemRequest.findMany({
    where: { userId, status: "pending" },
    select: { entityType: true, entityId: true },
  });
  const now = new Date();
  await tx.itemRequest.updateMany({
    where: { userId, status: "pending" },
    data: { status: "cancelled", updatedAt: now },
  });
  for (const { entityType, entityId } of waiting) {
    if (entityType === "asset") {
      await releaseAssetPending(tx, entityId, organizationId);
    }
  }
  await tx.assetReservation.updateMany({
    where: {
      userId,
      OR: [
        { status: "pending" },
        { status: "approved", endDate: { gte: utcDay(now) } },
      ],
    },
    data: { status: "cancelled" },
  });
}
