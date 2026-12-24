import { requirePageAccess } from "@/lib/page-guards";
import Breadcrumb from "@/components/Breadcrumb";
import { getReservations } from "./data";
import ReservationsCalendarClient from "./ReservationsCalendarClient";
import MyItemRequestsClient from "./MyItemRequestsClient";

export const metadata = {
  title: "Asset Tracker - Reservations",
  description: "View asset reservation calendar",
};

export default async function ReservationsPage() {
  const ctx = await requirePageAccess({ permission: "reservation:view" });

  // Without reservation:approve a viewer only sees their own reservations
  const reservations = await getReservations({
    userId: ctx.userId,
    canApprove: ctx.permissions.has("reservation:approve"),
    organizationId: ctx.organization?.id ?? null,
  });

  // Serialize dates for the client component
  const serialized = reservations.map((r) => ({
    id: r.id,
    startDate: r.startDate.toISOString(),
    endDate: r.endDate.toISOString(),
    status: r.status,
    user: { firstname: r.user.firstname, lastname: r.user.lastname },
    asset: { assetname: r.asset.assetname, assettag: r.asset.assettag },
  }));

  return (
    <div className="space-y-6 p-6">
      <Breadcrumb
        options={[
          { label: "Home", href: "/" },
          { label: "Reservations", href: "/reservations" },
        ]}
      />
      <h1 className="text-title">Reservations</h1>
      <ReservationsCalendarClient reservations={serialized} />
      {!ctx.isAdmin && <MyItemRequestsClient />}
    </div>
  );
}
