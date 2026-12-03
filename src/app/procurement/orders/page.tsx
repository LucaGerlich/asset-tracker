import { requirePageAccess } from "@/lib/page-guards";
import Breadcrumb from "@/components/Breadcrumb";
import PurchaseOrderList from "./ui/PurchaseOrderList";

export const metadata = {
  title: "Asset Tracker - Purchase Orders",
  description: "Manage purchase orders",
};

export default async function PurchaseOrdersPage() {
  await requirePageAccess({ permission: "procurement:view" });

  const breadcrumbOptions = [
    { label: "Home", href: "/" },
    { label: "Procurement", href: "/procurement" },
    { label: "Purchase Orders", href: "/procurement/orders" },
  ];

  return (
    <>
      <Breadcrumb options={breadcrumbOptions} />
      <PurchaseOrderList />
    </>
  );
}
