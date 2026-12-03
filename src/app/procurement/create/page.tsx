import { requirePageAccess } from "@/lib/page-guards";
import Breadcrumb from "@/components/Breadcrumb";
import CreatePurchaseRequest from "./ui/CreatePurchaseRequest";

export const metadata = {
  title: "Asset Tracker - New Purchase Request",
  description: "Create a new purchase request",
};

export default async function CreatePurchaseRequestPage() {
  await requirePageAccess({ permission: "procurement:create" });

  const breadcrumbOptions = [
    { label: "Home", href: "/" },
    { label: "Procurement", href: "/procurement" },
    { label: "New Request", href: "/procurement/create" },
  ];

  return (
    <>
      <Breadcrumb options={breadcrumbOptions} />
      <CreatePurchaseRequest />
    </>
  );
}
