import { pageFeatureState, requirePageAccess } from "@/lib/page-guards";
import Breadcrumb from "@/components/Breadcrumb";
import { FeatureUnavailable } from "@/components/FeatureUnavailable";
import CreatePurchaseRequest from "./ui/CreatePurchaseRequest";

export const metadata = {
  title: "Asset Tracker - New Purchase Request",
  description: "Create a new purchase request",
};

export default async function CreatePurchaseRequestPage() {
  const ctx = await requirePageAccess({ permission: "procurement:create" });
  // Creating is what the feature grants; the lists and order views stay open.
  const feature = pageFeatureState(ctx, "procurement");

  const breadcrumbOptions = [
    { label: "Home", href: "/" },
    { label: "Procurement", href: "/procurement" },
    { label: "New Request", href: "/procurement/create" },
  ];

  return (
    <>
      <Breadcrumb options={breadcrumbOptions} />
      {feature.available ? (
        <CreatePurchaseRequest />
      ) : (
        <FeatureUnavailable
          feature="procurement"
          billingEnabled={feature.billingEnabled}
        />
      )}
    </>
  );
}
