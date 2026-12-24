import { requirePageAccess } from "@/lib/page-guards";
import type { Permission } from "@/lib/rbac";
import Breadcrumb from "@/components/Breadcrumb";
import ProcurementDetail from "./ui/ProcurementDetail";

interface PageProps {
  params: Promise<{ id: string }>;
}

export const metadata = {
  title: "Asset Tracker - Purchase Request Details",
  description: "View purchase request details",
};

export default async function ProcurementDetailPage({ params }: PageProps) {
  const { id } = await params;
  const ctx = await requirePageAccess({ permission: "procurement:view" });
  const can = (permission: Permission) =>
    ctx.isAdmin || ctx.permissions.has(permission);

  const breadcrumbOptions = [
    { label: "Home", href: "/" },
    { label: "Procurement", href: "/procurement" },
    { label: "Request Details", href: `/procurement/${id}` },
  ];

  return (
    <>
      <Breadcrumb options={breadcrumbOptions} />
      <ProcurementDetail
        userId={ctx.userId}
        isAdmin={ctx.isAdmin}
        canCreate={can("procurement:create")}
        canApprove={can("procurement:approve")}
        canManageOrders={can("procurement:manage_orders")}
      />
    </>
  );
}
