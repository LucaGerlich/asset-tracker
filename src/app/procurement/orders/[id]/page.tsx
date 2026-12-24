import { requirePageAccess } from "@/lib/page-guards";
import Breadcrumb from "@/components/Breadcrumb";
import PurchaseOrderDetail from "./ui/PurchaseOrderDetail";

interface PageProps {
  params: Promise<{ id: string }>;
}

export const metadata = {
  title: "Asset Tracker - Purchase Order Details",
  description: "View purchase order details",
};

export default async function PurchaseOrderDetailPage({ params }: PageProps) {
  const { id } = await params;
  const ctx = await requirePageAccess({ permission: "procurement:view" });
  const canReceive = ctx.isAdmin || ctx.permissions.has("procurement:receive");

  const breadcrumbOptions = [
    { label: "Home", href: "/" },
    { label: "Procurement", href: "/procurement" },
    { label: "Purchase Orders", href: "/procurement/orders" },
    { label: "Order Details", href: `/procurement/orders/${id}` },
  ];

  return (
    <>
      <Breadcrumb options={breadcrumbOptions} />
      <PurchaseOrderDetail canReceive={canReceive} />
    </>
  );
}
