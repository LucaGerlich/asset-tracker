import prisma from "@/lib/prisma";
import { AUDIT_ACTIONS, createAuditLog } from "@/lib/audit-log";
import { getKitItemNames } from "@/lib/kit-items";
import { NO_LICENCE_RIGHTS } from "@/lib/licence-key";
import { logger } from "@/lib/logger";

export type HandOverEntity =
  "asset" | "accessory" | "license" | "consumable" | "component";

interface HandOver {
  action: "ASSIGN" | "UNASSIGN";
  entity: HandOverEntity;
  entityId: string;
  actorId: string | null | undefined;
  organizationId: string | null | undefined;
  /** Who got the item, or gave it back. */
  userId?: string | null;
  details?: Record<string, unknown>;
}

/** The name of an item of the organization, as the lists show it. */
async function itemName(
  entity: HandOverEntity,
  id: string,
  organizationId: string | null,
): Promise<string | undefined> {
  switch (entity) {
    case "asset": {
      const row = await prisma.asset.findFirst({
        where: { assetid: id, organizationId },
        select: { assetname: true },
      });
      return row?.assetname;
    }
    case "accessory": {
      const row = await prisma.accessories.findFirst({
        where: { accessorieid: id, organizationId },
        select: { accessoriename: true },
      });
      return row?.accessoriename;
    }
    case "consumable": {
      const row = await prisma.consumable.findFirst({
        where: { consumableid: id, organizationId },
        select: { consumablename: true },
      });
      return row?.consumablename;
    }
    case "component": {
      const row = await prisma.component.findFirst({
        where: { id, organizationId },
        select: { name: true },
      });
      return row?.name;
    }
    case "license": {
      // A licence has no name of its own; the key in the label is masked.
      const names = await getKitItemNames(
        prisma,
        [{ entityType: "licence", entityId: id }],
        organizationId,
        // Stored in the trail, which more people read than may see holders.
        NO_LICENCE_RIGHTS,
      );
      return names.get(id);
    }
  }
}

/**
 * Audit entry for an item handed to or taken back from someone. It sits on the
 * item and names both, so that the history of either reads without ids. Never
 * throws: the hand-over has already happened.
 */
export async function logHandOver(handOver: HandOver): Promise<void> {
  const { action, entity, entityId, userId } = handOver;
  const organizationId = handOver.organizationId ?? null;
  try {
    const [item, person] = await Promise.all([
      itemName(entity, entityId, organizationId),
      userId
        ? prisma.user.findFirst({
            where: { userid: userId, organizationId },
            select: { firstname: true, lastname: true },
          })
        : null,
    ]);
    await createAuditLog({
      userId: handOver.actorId ?? null,
      action: AUDIT_ACTIONS[action],
      entity,
      entityId,
      details: {
        item,
        ...(userId
          ? {
              userId,
              user: person && `${person.firstname} ${person.lastname}`,
            }
          : {}),
        ...handOver.details,
      },
    });
  } catch (error) {
    logger.error("Failed to log a hand-over", { error, entity, entityId });
  }
}

/** Both entries of a change of the single holder of a licence, if it changed. */
export async function logHolderChange({
  from,
  to,
  ...licence
}: Pick<HandOver, "entityId" | "actorId" | "organizationId"> & {
  from: string | null;
  to: string | null;
}): Promise<void> {
  if (from === to) return;
  const handOver = { ...licence, entity: "license" } as const;
  if (from) {
    await logHandOver({ ...handOver, action: "UNASSIGN", userId: from });
  }
  if (to) await logHandOver({ ...handOver, action: "ASSIGN", userId: to });
}
