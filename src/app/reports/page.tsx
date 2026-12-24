import { pageFeatureState, requirePageAccess } from "@/lib/page-guards";
import ReportsPage from "./ui/ReportsPage";
import Breadcrumb from "@/components/Breadcrumb";
import { getReportData } from "./data";

export const metadata = {
  title: "Asset Tracker - Reports",
  description: "View analytics and generate reports",
};

export default async function Page() {
  const ctx = await requirePageAccess({ permission: "report:view" });
  const reportData = await getReportData(ctx.organization?.id ?? null);

  const breadcrumbOptions = [
    { label: "Home", href: "/" },
    { label: "Reports", href: "/reports" },
  ];

  return (
    <>
      <Breadcrumb options={breadcrumbOptions} />
      <ReportsPage
        data={reportData}
        warrantyAssets={reportData.warrantyAssets}
        depreciationAssets={reportData.depreciationAssets}
        canExport={ctx.permissions.has("report:export")}
        features={ctx.entitlements.features}
        billingEnabled={
          pageFeatureState(ctx, "advanced_reports").billingEnabled
        }
      />
    </>
  );
}
