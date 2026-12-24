import { redirect } from "next/navigation";
import Breadcrumb from "@/components/Breadcrumb";
import KanbanBoard from "./ui/KanbanBoard";
import { getOrganizationContext } from "@/lib/organization-context";
import { getAdminUsers, getTickets } from "./data";
import { requireAuth } from "@/lib/auth-guards";

export const metadata = {
  title: "Tickets - Asset Tracker",
  description: "Manage user tickets and requests",
};

export default async function TicketsPage() {
  const session = await requireAuth();

  if (!session.user.isAdmin) {
    redirect("/dashboard");
  }

  const ctx = await getOrganizationContext();
  const organizationId = ctx?.organization?.id ?? null;
  const [tickets, adminUsers] = await Promise.all([
    getTickets(organizationId),
    getAdminUsers(organizationId),
  ]);

  return (
    <div>
      <Breadcrumb
        options={[
          { label: "Home", href: "/" },
          { label: "Admin", href: "/admin/settings" },
          { label: "Tickets" },
        ]}
      />
      <div className="mt-6">
        <h1 className="text-title mb-6">Ticket Management</h1>
        <KanbanBoard tickets={tickets} adminUsers={adminUsers} />
      </div>
    </div>
  );
}
