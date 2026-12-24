import type { KitItem, Prisma } from "@prisma/client";
import { ACTIVE_CHECKOUT_STATUSES } from "@/lib/asset-checkout";
import { checkOutAsset } from "@/lib/asset-assignment";
import { STATUS } from "@/lib/asset-status";
import { lockItem } from "@/lib/item-lock";
import { getKitItemNames } from "@/lib/kit-items";
import type { LicenceRights } from "@/lib/licence-key";
import { assignLicenceSeat, countSeatsInUse } from "@/lib/licence-seats";
import { refuse } from "@/lib/request-items";

type Tx = Prisma.TransactionClient;

export interface KitCheckoutResult {
  entityType: string;
  entityId: string;
  status: "checked_out" | "assigned" | "already_assigned";
  detail?: string;
}

interface KitCheckoutInput {
  kit: { name: string; items: KitItem[] };
  userId: string;
  organizationId: string | null;
  actorId: string;
  /** What the person handing out may see; refusals name what is missing. */
  rights: LicenceRights;
  notes: string;
}

interface Line extends KitCheckoutInput {
  item: KitItem;
  name: string | null;
  results: KitCheckoutResult[];
}

/** What a line could not hand out, as a part of the refusal; null when done. */
type Shortfall = string | null;

async function handOutAssets(tx: Tx, line: Line): Promise<Shortfall> {
  const { item, organizationId, userId, actorId, notes, results } = line;
  const candidates = await tx.asset.findMany({
    where: {
      assetcategorytypeid: item.entityId,
      organizationId,
      checkouts: { none: { status: { in: ACTIVE_CHECKOUT_STATUSES } } },
      userAssets: { none: {} },
    },
    select: {
      assetid: true,
      assetname: true,
      statusType: { select: { statustypename: true } },
    },
    orderBy: { assettag: "asc" },
  });

  let count = 0;
  for (const asset of candidates) {
    if (count === item.quantity) break;
    // Someone is waiting for the answer to their request for this one.
    if (asset.statusType?.statustypename === STATUS.pending) continue;
    const outcome = await checkOutAsset(tx, {
      assetId: asset.assetid,
      organizationId,
      actorId,
      target: { type: "user", userId },
      notes,
    });
    // Retired, reserved or taken in the meantime: try the next one.
    if (!outcome.ok || outcome.idempotent) continue;
    count += 1;
    results.push({
      entityType: item.entityType,
      entityId: asset.assetid,
      status: "checked_out",
      detail: asset.assetname,
    });
  }

  if (count === item.quantity) return null;
  const category = line.name ?? "a deleted category";
  return `${item.quantity - count} of ${item.quantity} assets in ${category}`;
}

async function handOutAccessory(tx: Tx, line: Line): Promise<Shortfall> {
  const { item, organizationId, userId, results } = line;
  const found = await lockItem(tx, "accessory", item.entityId, organizationId);
  if (!found) return "a deleted accessory";

  // One row per person and accessory, as when it is assigned on its own.
  const existing = await tx.userAccessoires.findFirst({
    where: { userid: userId, accessorieid: item.entityId },
    select: { useraccessoiresid: true },
  });
  if (!existing) {
    await tx.userAccessoires.create({
      data: {
        userid: userId,
        accessorieid: item.entityId,
        creation_date: new Date(),
      },
    });
  }
  results.push({
    entityType: item.entityType,
    entityId: item.entityId,
    status: existing ? "already_assigned" : "assigned",
  });
  return null;
}

async function handOutLicence(tx: Tx, line: Line): Promise<Shortfall> {
  const { item, organizationId, userId, actorId, results } = line;
  const licence = (await lockItem(tx, "licence", item.entityId, organizationId))
    ? await tx.licence.findFirst({
        where: { licenceid: item.entityId, organizationId },
        select: { seatCount: true, licenceduserid: true },
      })
    : null;
  if (!licence) return "a deleted licence";

  const ownSeat = await tx.licenceSeatAssignment.findFirst({
    where: { licenceId: item.entityId, userId, unassignedAt: null },
    select: { id: true },
  });
  const done = {
    entityType: item.entityType,
    entityId: item.entityId,
  };
  if (ownSeat || licence.licenceduserid === userId) {
    results.push({ ...done, status: "already_assigned" });
    return null;
  }

  const inUse = await countSeatsInUse(
    tx,
    item.entityId,
    licence.licenceduserid,
  );
  if (inUse >= licence.seatCount) {
    return `a free seat of ${line.name ?? "a licence"}`;
  }
  const seat = await assignLicenceSeat(tx, {
    licenceId: item.entityId,
    userId,
    assignedBy: actorId,
  });
  results.push({
    ...done,
    status: "assigned",
    detail: `Seat ${seat.seatNumber}`,
  });
  return null;
}

/** Components go into an asset: the first one this kit hands out. */
async function handOutComponent(tx: Tx, line: Line): Promise<Shortfall> {
  const { item, organizationId, actorId, notes, results } = line;
  const component = (await lockItem(
    tx,
    "component",
    item.entityId,
    organizationId,
  ))
    ? await tx.component.findFirst({
        where: { id: item.entityId, organizationId },
        select: { remainingQuantity: true },
      })
    : null;
  if (!component) return "a deleted component";

  const label = `component ${line.name ?? item.entityId}`;
  const asset = results.find((r) => r.status === "checked_out");
  if (!asset) return `an asset to hold ${label}`;

  const taken = await tx.component.updateMany({
    where: {
      id: item.entityId,
      remainingQuantity: { gte: item.quantity },
    },
    data: { remainingQuantity: { decrement: item.quantity } },
  });
  if (taken.count !== 1) {
    return `${item.quantity} of ${label} (${component.remainingQuantity} in stock)`;
  }
  await tx.componentCheckout.create({
    data: {
      componentId: item.entityId,
      assetId: asset.entityId,
      quantity: item.quantity,
      checkedOutBy: actorId,
      notes,
    },
  });
  results.push({
    entityType: item.entityType,
    entityId: item.entityId,
    status: "checked_out",
  });
  return null;
}

// Assets first: components need one of them to go into.
const LINE_HANDLERS = [
  ["asset_category", handOutAssets],
  ["component", handOutComponent],
  ["accessory", handOutAccessory],
  ["licence", handOutLicence],
] as const;

/**
 * Hands out a whole kit inside the caller's transaction. When anything is
 * missing it throws a request refusal that lists it, so that the transaction
 * rolls back and nothing is handed out.
 */
export async function checkOutKit(
  tx: Tx,
  input: KitCheckoutInput,
): Promise<KitCheckoutResult[]> {
  const { items } = input.kit;
  if (items.length === 0) {
    throw refuse(409, "This kit has no items to check out.");
  }

  const names = await getKitItemNames(
    tx,
    items,
    input.organizationId,
    input.rights,
  );
  const results: KitCheckoutResult[] = [];
  const missing: string[] = [];
  for (const [entityType, handOut] of LINE_HANDLERS) {
    for (const item of items.filter((i) => i.entityType === entityType)) {
      const shortfall = await handOut(tx, {
        ...input,
        item,
        name: names.get(item.entityId) ?? null,
        results,
      });
      if (shortfall) missing.push(shortfall);
    }
  }

  if (missing.length > 0) {
    throw refuse(
      409,
      `Nothing was checked out. Missing: ${missing.join("; ")}.`,
    );
  }
  return results;
}
