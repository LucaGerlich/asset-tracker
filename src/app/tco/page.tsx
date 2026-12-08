import { pageFeatureState, requirePageAccess } from "@/lib/page-guards";
import Breadcrumb from "@/components/Breadcrumb";
import { FeatureUnavailable } from "@/components/FeatureUnavailable";
import TCODashboard from "./ui/TCODashboard";

export const metadata = {
  title: "Asset Tracker - TCO Analysis",
  description: "Total Cost of Ownership analysis across asset categories",
};

export default async function Page() {
  const ctx = await requirePageAccess({});
  const feature = pageFeatureState(ctx, "tco_dashboard");

  return (
    <>
      <Breadcrumb
        options={[
          { label: "Home", href: "/" },
          { label: "TCO Analysis", href: "/tco" },
        ]}
      />
      {feature.available ? (
        <TCODashboard />
      ) : (
        <FeatureUnavailable
          feature="tco_dashboard"
          billingEnabled={feature.billingEnabled}
        />
      )}
    </>
  );
}
