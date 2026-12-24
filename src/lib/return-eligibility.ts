import { isPastDay } from "@/lib/calendar-days";

interface ReturnableRequest {
  source?: "request" | "reservation";
  status: string;
  entityType: string;
  entityId?: string | null;
}

/**
 * A "Return item" action is only valid for approved, non-consumable requests
 * that carry the entity id, because POST /api/requests needs it to unassign.
 * An approved reservation only blocks dates, so there is nothing to return.
 */
export function canRequestReturn(request: ReturnableRequest): boolean {
  return (
    request.source !== "reservation" &&
    request.status === "approved" &&
    request.entityType !== "consumable" &&
    Boolean(request.entityId)
  );
}

/**
 * The status to show for an item request. "Overdue" is not stored: it is an
 * approved loan whose end date has passed. Consumables are never due back.
 */
export function requestDisplayStatus(request: {
  status: string;
  entityType: string;
  endDate?: string | null;
}): string {
  const overdue =
    request.status === "approved" &&
    request.entityType !== "consumable" &&
    Boolean(request.endDate) &&
    isPastDay(request.endDate!);
  return overdue ? "overdue" : request.status;
}
