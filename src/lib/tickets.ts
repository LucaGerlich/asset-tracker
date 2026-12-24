import type { Prisma } from "@prisma/client";

const person = {
  userid: true,
  username: true,
  firstname: true,
  lastname: true,
} as const;

/**
 * What every answer about a ticket loads. Addresses only for viewers who may
 * see the user list.
 */
export function ticketInclude(showEmail: boolean) {
  return {
    user_tickets_createdByTouser: {
      select: { ...person, email: showEmail },
    },
    user_tickets_assignedToTouser: {
      select: { ...person, email: showEmail },
    },
    ticket_comments: {
      include: { user: { select: person } },
      orderBy: { createdAt: "asc" },
    },
  } satisfies Prisma.ticketsInclude;
}

/** The names the interface knows the relations of a ticket by. */
export function toTicket<
  C,
  T extends {
    user_tickets_createdByTouser: C;
    user_tickets_assignedToTouser?: unknown;
    ticket_comments?: unknown;
  },
>(row: T) {
  return {
    ...row,
    creator:
      row.user_tickets_createdByTouser as T["user_tickets_createdByTouser"],
    assignee:
      (row.user_tickets_assignedToTouser as T["user_tickets_assignedToTouser"]) ??
      null,
    comments: (row.ticket_comments ?? []) as NonNullable<T["ticket_comments"]>,
  };
}

/** The same ticket without the addresses of its people. */
export function withoutEmails<
  T extends { creator?: unknown; assignee?: unknown },
>(ticket: T) {
  const strip = (value: unknown) => {
    if (!value || typeof value !== "object") return value ?? null;
    const { email: _email, ...rest } = value as { email?: unknown };
    return rest;
  };
  const creator = strip(ticket.creator);
  const assignee = strip(ticket.assignee);
  return {
    ...ticket,
    creator,
    assignee,
    user_tickets_createdByTouser: creator,
    user_tickets_assignedToTouser: assignee,
  };
}
