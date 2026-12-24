import ReturnItemButton from "@/components/ReturnItemButton";
import prisma from "@/lib/prisma";
import { holdsItem } from "@/lib/request-items";

interface ReturnHeldItemProps {
  entityType: string;
  entityId: string;
  entityName: string;
  userId: string;
}

/** The Return button on an item's page, for the person who holds the item. */
export async function ReturnHeldItem({ userId, ...item }: ReturnHeldItemProps) {
  if (!(await holdsItem(prisma, item.entityType, item.entityId, userId))) {
    return null;
  }
  return (
    <div className="mb-4 flex justify-end">
      <ReturnItemButton {...item} />
    </div>
  );
}
