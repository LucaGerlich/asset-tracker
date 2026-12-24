import { requirePageAccess } from "@/lib/page-guards";
import MaintenancePageClient from "./ui/MaintenancePageClient";
import Breadcrumb from "@/components/Breadcrumb";
import { getUserOptions } from "@/lib/data";
import { assignableUsers } from "@/lib/user-status";

export const metadata = {
  title: "Maintenance Schedules - Asset Tracker",
  description: "Manage maintenance schedules",
};

export default async function MaintenancePage() {
  await requirePageAccess({ permission: "asset:edit" });
  // Names only: assigning a task does not need the right to view users
  const users = assignableUsers(await getUserOptions());

  return (
    <>
      <Breadcrumb
        options={[{ label: "Dashboard", href: "/" }, { label: "Maintenance" }]}
      />
      <MaintenancePageClient users={users} />
    </>
  );
}
