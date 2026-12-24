/** What a person still has or waits for, shown before their data is removed. */
import prisma from "@/lib/prisma";
import { utcDay } from "@/lib/calendar-days";

export interface Holding {
  kind: "Asset" | "Accessory" | "Licence" | "Request" | "Reservation";
  label: string;
}

const tagged = (asset: { assetname: string; assettag: string }) =>
  `${asset.assetname} (${asset.assettag})`;

export async function findHoldings(userId: string): Promise<Holding[]> {
  const licenceName = {
    select: {
      manufacturer: { select: { manufacturername: true } },
      licenceCategoryType: { select: { licencecategorytypename: true } },
    },
  };
  const [assets, accessories, licences, seats, requests, reservations] =
    await Promise.all([
      prisma.userAssets.findMany({
        where: { userid: userId },
        select: { asset: { select: { assetname: true, assettag: true } } },
      }),
      prisma.userAccessoires.findMany({
        where: { userid: userId },
        select: { accessories: { select: { accessoriename: true } } },
      }),
      prisma.licence.findMany({
        where: { licenceduserid: userId },
        ...licenceName,
      }),
      prisma.licenceSeatAssignment.findMany({
        where: { userId, unassignedAt: null },
        select: { licence: licenceName },
      }),
      prisma.itemRequest.findMany({
        where: {
          userId,
          // An approved consumable request is used up, nothing is held.
          OR: [
            { status: { in: ["pending", "return_pending"] } },
            { status: "approved", entityType: { not: "consumable" } },
          ],
        },
        select: { entityType: true, status: true },
      }),
      prisma.assetReservation.findMany({
        where: {
          userId,
          OR: [
            { status: "pending" },
            { status: "approved", endDate: { gte: utcDay(new Date()) } },
          ],
        },
        select: { asset: { select: { assetname: true, assettag: true } } },
      }),
    ]);

  const licenceLabel = (licence: (typeof licences)[number]) =>
    `${licence.manufacturer.manufacturername} ${licence.licenceCategoryType.licencecategorytypename}`;

  return [
    ...assets.map((row): Holding => ({
      kind: "Asset",
      label: tagged(row.asset),
    })),
    ...accessories.map((row): Holding => ({
      kind: "Accessory",
      label: row.accessories.accessoriename,
    })),
    ...[...licences, ...seats.map((seat) => seat.licence)].map(
      (row): Holding => ({ kind: "Licence", label: licenceLabel(row) }),
    ),
    ...requests.map((row): Holding => ({
      kind: "Request",
      label: `${row.entityType}, ${row.status.replace("_", " ")}`,
    })),
    ...reservations.map((row): Holding => ({
      kind: "Reservation",
      label: tagged(row.asset),
    })),
  ];
}
