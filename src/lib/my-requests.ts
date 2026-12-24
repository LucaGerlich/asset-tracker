/** The rows of "My Item Requests": item requests and asset reservations. */
import { isPastDay } from "@/lib/calendar-days";

export interface ItemRequestPayload {
  id: string;
  entityType: string;
  entityId: string;
  entityName: string;
  status: string;
  notes: string | null;
  quantity: number;
  endDate: string | null;
  createdAt: string;
}

export interface ReservationPayload {
  id: string;
  assetId: string;
  status: string;
  notes: string | null;
  endDate: string;
  createdAt: string;
  asset: { assetname: string; assettag: string };
}

export interface MyRequestRow extends ItemRequestPayload {
  source: "request" | "reservation";
}

export function toMyRequestRows(
  requests: ItemRequestPayload[],
  reservations: ReservationPayload[],
): MyRequestRow[] {
  const rows: MyRequestRow[] = [
    ...requests.map((r) => ({ ...r, source: "request" as const })),
    ...reservations.map((r) => ({
      source: "reservation" as const,
      id: r.id,
      entityType: "asset",
      entityId: r.assetId,
      entityName: `${r.asset.assetname} (${r.asset.assettag})`,
      status: r.status,
      notes: r.notes,
      quantity: 1,
      endDate: r.endDate,
      createdAt: r.createdAt,
    })),
  ];
  return rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** Pending rows, and approved bookings that have not ended yet. */
export function canCancel(row: MyRequestRow): boolean {
  if (row.status === "pending") return true;
  return (
    row.source === "reservation" &&
    row.status === "approved" &&
    Boolean(row.endDate) &&
    !isPastDay(row.endDate!)
  );
}

/** The call that cancels a row: each kind has its own route. */
export function cancelCall(row: MyRequestRow) {
  return {
    url:
      row.source === "reservation"
        ? "/api/asset/reservations"
        : "/api/requests",
    body: { id: row.id, status: "cancelled" },
  };
}
