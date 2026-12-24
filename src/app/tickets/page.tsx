import Breadcrumb from "@/components/Breadcrumb";
import TicketsPageClient from "./ui/TicketsPageClient";
import { requireAuth } from "@/lib/auth-guards";
import { mayReadFreshdesk } from "@/lib/freshdesk/connected";
import { redirect } from "next/navigation";

export const metadata = {
  title: "Asset Tracker - Freshdesk Tickets",
  description: "View IT support tickets from Freshdesk",
};

export default async function Page() {
  const session = await requireAuth();
  // The Freshdesk account is read by super-admins; everybody else has the
  // tickets of this application.
  if (!(await mayReadFreshdesk(session.user))) redirect("/user/tickets");

  const breadcrumbOptions = [
    { label: "Home", href: "/" },
    { label: "Freshdesk Tickets", href: "/tickets" },
  ];

  return (
    <>
      <Breadcrumb options={breadcrumbOptions} />
      <TicketsPageClient isAdmin />
    </>
  );
}
