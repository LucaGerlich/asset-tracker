import { requirePageAccess } from "@/lib/page-guards";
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
  await requirePageAccess({ permission: "procurement:view" });

  const breadcrumbOptions = [
    { label: "Home", href: "/" },
    { label: "Procurement", href: "/procurement" },
    { label: "Request Details", href: `/procurement/${id}` },
  ];

  return (
    <>
      <Breadcrumb options={breadcrumbOptions} />
      <ProcurementDetail />
    </>
  );
}
