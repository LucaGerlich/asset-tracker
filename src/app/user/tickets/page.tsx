import Link from "next/link";
import Breadcrumb from "@/components/Breadcrumb";
import { Button } from "@/components/ui/button";
import {
  isFreshdeskConnected,
  mayReadFreshdesk,
} from "@/lib/freshdesk/connected";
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
  const showFreshdesk =
    (await mayReadFreshdesk(session.user)) && (await isFreshdeskConnected());

  return (
    <div>
      <Breadcrumb
        options={[{ label: "Home", href: "/" }, { label: "My Tickets" }]}
      />
      <div className="mt-6">
        <div className="mb-6 flex items-center justify-between gap-4">
          <h1 className="text-title">My Tickets</h1>
          {showFreshdesk && (
            <Button asChild variant="outline">
              <Link href="/tickets">Freshdesk tickets</Link>
            </Button>
          )}
        </div>
        <UserTicketsPage tickets={tickets} />
      </div>
    </div>
  );
}
