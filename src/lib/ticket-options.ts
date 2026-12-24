/**
 * The statuses and priorities a ticket can have, for the API schemas and the
 * ticket views alike.
 */
export const TICKET_STATUSES = [
  { value: "new", label: "New", dot: "dot-blue", column: "bg-signal-blue" },
  {
    value: "in_progress",
    label: "In Progress",
    dot: "dot-amber",
    column: "bg-signal-amber",
  },
  {
    value: "completed",
    label: "Completed",
    dot: "dot-green",
    column: "bg-signal-green",
  },
  {
    value: "cancelled",
    label: "Cancelled",
    dot: "dot-gray",
    column: "bg-muted-foreground",
  },
] as const;

export const TICKET_PRIORITIES = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
  { value: "urgent", label: "Urgent" },
] as const;

export type TicketStatus = (typeof TICKET_STATUSES)[number]["value"];

/** A stored status the list does not know counts as the first one. */
export function ticketStatus(status: string): TicketStatus {
  return (
    TICKET_STATUSES.find((s) => s.value === status)?.value ??
    TICKET_STATUSES[0].value
  );
}
