import { requirePageAccess } from "@/lib/page-guards";
import Breadcrumb from "@/components/Breadcrumb";
import ProcurementList from "./ui/ProcurementList";

export const metadata = {
  title: "Asset Tracker - Procurement",
  description: "Manage purchase requests and orders",
};

export default async function ProcurementPage() {
  const ctx = await requirePageAccess({ permission: "procurement:view" });
  const canCreate = ctx.isAdmin || ctx.permissions.has("procurement:create");

  const breadcrumbOptions = [
    { label: "Home", href: "/" },
    { label: "Procurement", href: "/procurement" },
  ];

  return (
    <>
      <Breadcrumb options={breadcrumbOptions} />
      <ProcurementList canCreate={canCreate} />
    </>
  );
}
