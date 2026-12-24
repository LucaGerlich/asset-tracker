import Breadcrumb from "@/components/Breadcrumb";
import TicketsPageClient from "./ui/TicketsPageClient";
import { requireAuth } from "@/lib/auth-guards";

export const metadata = {
  title: "Asset Tracker - IT Tickets",
  description: "View IT support tickets from Freshdesk",
};

export default async function Page() {
  const session = await requireAuth();

  const breadcrumbOptions = [
    { label: "Home", href: "/" },
    { label: "IT Tickets", href: "/tickets" },
  ];

  return (
    <>
      <Breadcrumb options={breadcrumbOptions} />
      <TicketsPageClient isAdmin={session.user.isAdmin || false} />
    </>
  );
}
