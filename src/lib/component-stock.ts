import type { Prisma } from "@prisma/client";
import { lockItem } from "@/lib/item-lock";
import { refuse } from "@/lib/request-items";

type Tx = Prisma.TransactionClient;

/**
 * The stock columns to write when a component's quantities are edited. The
 * remaining stock follows from what is checked out, so it is recalculated under
 * a row lock that check-outs and check-ins also wait for.
 * Throws a request refusal when the numbers do not fit.
 */
export async function componentStock(
  tx: Tx,
  componentId: string,
  organizationId: string | null,
  change: { totalQuantity?: number; remainingQuantity?: number },
): Promise<{ remainingQuantity?: number }> {
  const { totalQuantity, remainingQuantity } = change;
  if (totalQuantity === undefined && remainingQuantity === undefined) return {};

  const locked = await lockItem(tx, "component", componentId, organizationId);
  const current = locked
    ? await tx.component.findFirst({
        where: { id: componentId, organizationId },
        select: { totalQuantity: true },
      })
    : null;
  if (!current) throw refuse(404, "Component not found");

  const open = await tx.componentCheckout.aggregate({
    where: { componentId, returnedAt: null },
    _sum: { quantity: true },
  });
  const inUse = open._sum?.quantity ?? 0;
  const total = totalQuantity ?? current.totalQuantity;

  if (total !== current.totalQuantity && total < inUse) {
    throw refuse(
      409,
      `${inUse} are checked out. The total quantity cannot be lower than that.`,
    );
  }
  const available = Math.max(0, total - inUse);
  if (remainingQuantity === undefined) return { remainingQuantity: available };
  if (remainingQuantity > available) {
    throw refuse(
      400,
      "remainingQuantity cannot exceed totalQuantity minus what is checked out",
    );
  }
  return { remainingQuantity };
}

/** Puts everything still checked out to an asset back into stock. */
export async function returnComponentsOfAsset(
  tx: Tx,
  assetId: string,
): Promise<void> {
  const open = await tx.componentCheckout.findMany({
    where: { assetId, returnedAt: null },
    select: { id: true, componentId: true, quantity: true },
  });
  for (const checkout of open) {
    // Only the writer that closes the check-out restocks it.
    const claimed = await tx.componentCheckout.updateMany({
      where: { id: checkout.id, returnedAt: null },
      data: { returnedAt: new Date() },
    });
    if (claimed.count !== 1) continue;
    await tx.component.update({
      where: { id: checkout.componentId },
      data: { remainingQuantity: { increment: checkout.quantity } },
    });
  }
}
