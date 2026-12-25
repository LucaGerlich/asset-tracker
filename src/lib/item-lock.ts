import { Prisma } from "@prisma/client";
import { qualifiedTable } from "@/lib/db-schema";

export type LockableEntity =
  "asset" | "accessory" | "component" | "consumable" | "licence";

// Identifiers come from this fixed map only, never from input.
const LOCK_TARGETS: Record<
  LockableEntity,
  { table: string; idColumn: string }
> = {
  asset: { table: "asset", idColumn: "assetid" },
  accessory: { table: "accessories", idColumn: "accessorieid" },
  component: { table: "components", idColumn: "id" },
  consumable: { table: "consumable", idColumn: "consumableid" },
  licence: { table: "licence", idColumn: "licenceid" },
};

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Takes a row lock (SELECT ... FOR UPDATE) on one item of the organisation for
 * the rest of the transaction, so concurrent writers on the same item queue up.
 * Returns false when the item does not exist in that organisation.
 */
export async function lockItem(
  tx: Prisma.TransactionClient,
  entityType: LockableEntity,
  entityId: string,
  organizationId: string | null,
): Promise<boolean> {
  if (!UUID_PATTERN.test(entityId)) return false;
  const { table, idColumn } = LOCK_TARGETS[entityType];
  const organizationFilter =
    organizationId === null
      ? Prisma.sql`"organizationId" IS NULL`
      : Prisma.sql`"organizationId" = ${organizationId}::uuid`;
  const rows = await tx.$queryRaw<unknown[]>(
    Prisma.sql`SELECT 1 FROM ${Prisma.raw(qualifiedTable(table))} WHERE ${Prisma.raw(`"${idColumn}"`)} = ${entityId}::uuid AND ${organizationFilter} FOR UPDATE`,
  );
  return rows.length > 0;
}
