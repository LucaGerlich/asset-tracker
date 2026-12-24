import Breadcrumb from "@/components/Breadcrumb";
import UserTicketsPage from "./ui/UserTicketsPage";
import prisma from "@/lib/prisma";
import { ticketInclude, toTicket } from "@/lib/tickets";
import { requireAuth } from "@/lib/auth-guards";

export const metadata = {
  title: "My Tickets - Asset Tracker",
  description: "View and manage your support tickets",
};

async function getUserTickets(userId: string) {
  const rawTickets = await prisma.tickets.findMany({
    where: {
      createdBy: userId,
    },
    include: ticketInclude(false),
    orderBy: {
      createdAt: "desc",
    },
  });

  return rawTickets.map(toTicket);
}

export default async function TicketsPage() {
  const session = await requireAuth();

  const tickets = await getUserTickets(session.user.id!);

  return (
    <div>
      <Breadcrumb
        options={[{ label: "Home", href: "/" }, { label: "My Tickets" }]}
      />
      <div className="mt-6">
        <h1 className="text-title mb-6">My Tickets</h1>
        <UserTicketsPage tickets={tickets} />
      </div>
    </div>
  );
}
