import type { Prisma, PrismaClient } from "@prisma/client";
import { presentLicenceRow, type LicenceRights } from "@/lib/licence-key";
import {
  toKitEntityOptions,
  type KitEntityType,
} from "@/lib/kit-entity-options";

type Db = PrismaClient | Prisma.TransactionClient;

interface KitLine {
  entityType: string;
  entityId: string;
}

/**
 * The names of what a kit's lines point at, keyed by id and worded like the
 * pickers of the kit form. A line whose record is gone has no entry.
 */
export async function getKitItemNames(
  db: Db,
  items: KitLine[],
  organizationId: string | null,
  rights: LicenceRights,
): Promise<Map<string, string>> {
  const ids = (type: KitEntityType) =>
    items.filter((i) => i.entityType === type).map((i) => i.entityId);
  const [categories, accessories, licences, components] = await Promise.all([
    db.assetCategoryType.findMany({
      where: {
        assetcategorytypeid: { in: ids("asset_category") },
        organizationId,
      },
    }),
    db.accessories.findMany({
      where: { accessorieid: { in: ids("accessory") }, organizationId },
    }),
    db.licence.findMany({
      where: { licenceid: { in: ids("licence") }, organizationId },
    }),
    db.component.findMany({
      where: { id: { in: ids("component") }, organizationId },
    }),
  ]);

  const options = [
    ...toKitEntityOptions("asset_category", categories),
    ...toKitEntityOptions("accessory", accessories),
    // A licence key is a secret: the label only ever sees the masked one.
    ...toKitEntityOptions(
      "licence",
      licences.map((row) => presentLicenceRow(row, { ...rights, key: false })),
    ),
    ...toKitEntityOptions("component", components),
  ];
  return new Map(options.map((option) => [option.id, option.label]));
}

/** The page that shows what a kit line points at. */
export function kitItemHref({ entityType, entityId }: KitLine): string | null {
  switch (entityType) {
    case "asset_category":
      return `/assets?category=${entityId}`;
    case "accessory":
      return `/accessories/${entityId}`;
    case "licence":
      return `/licences/${entityId}`;
    case "component":
      return `/components/${entityId}`;
    default:
      return null;
  }
}
