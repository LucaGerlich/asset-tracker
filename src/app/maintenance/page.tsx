import { requirePageAccess } from "@/lib/page-guards";
import MaintenancePageClient from "./ui/MaintenancePageClient";
import Breadcrumb from "@/components/Breadcrumb";

export const metadata = {
  title: "Maintenance Schedules - Asset Tracker",
  description: "Manage maintenance schedules",
};

export default async function MaintenancePage() {
  await requirePageAccess({ permission: "asset:edit" });

  return (
    <>
      <Breadcrumb
        options={[{ label: "Dashboard", href: "/" }, { label: "Maintenance" }]}
      />
      <MaintenancePageClient />
    </>
  );
}
