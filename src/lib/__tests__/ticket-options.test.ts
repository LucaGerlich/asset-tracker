import { describe, it, expect } from "vitest";
import {
  TICKET_STATUSES,
  TICKET_PRIORITIES,
  ticketStatus,
} from "@/lib/ticket-options";
import { createTicketSchema, updateTicketSchema } from "@/lib/validation";

describe("ticket statuses and priorities", () => {
  it("has a board column for cancelled tickets", () => {
    expect(TICKET_STATUSES.map((s) => s.value)).toEqual([
      "new",
      "in_progress",
      "completed",
      "cancelled",
    ]);
  });

  it("shows a ticket with an unknown status in the first column", () => {
    expect(ticketStatus("banana")).toBe("new");
    expect(ticketStatus("cancelled")).toBe("cancelled");
  });

  it("accepts exactly the listed values", () => {
    for (const { value } of TICKET_STATUSES) {
      expect(updateTicketSchema.safeParse({ status: value }).success).toBe(
        true,
      );
    }
    for (const { value } of TICKET_PRIORITIES) {
      expect(
        createTicketSchema.safeParse({ title: "x", priority: value }).success,
      ).toBe(true);
    }
    expect(updateTicketSchema.safeParse({ status: "banana" }).success).toBe(
      false,
    );
    expect(updateTicketSchema.safeParse({ priority: "asap" }).success).toBe(
      false,
    );
  });
});
