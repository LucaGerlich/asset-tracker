import prisma from "@/lib/prisma";
import { ticketInclude, toTicket } from "@/lib/tickets";

/**
 * Tickets raised by users of one organization (scoped through the creator,
 * like /api/tickets). A viewer without an organization sees none: no query
 * runs, so the filter can never be dropped and widen to every tenant.
 */
export async function getTickets(organizationId: string | null) {
  if (!organizationId) return [];

  const rawTickets = await prisma.tickets.findMany({
    where: { user_tickets_createdByTouser: { organizationId } },
    include: ticketInclude(true),
    orderBy: {
      createdAt: "desc",
    },
  });

  return rawTickets.map(toTicket);
}

/** Admins of one organization, for the assignee picker. */
export async function getAdminUsers(organizationId: string | null) {
  if (!organizationId) return [];

  return await prisma.user.findMany({
    where: {
      isadmin: true,
      organizationId,
    },
    select: {
      userid: true,
      username: true,
      firstname: true,
      lastname: true,
    },
    orderBy: {
      firstname: "asc",
    },
  });
}
