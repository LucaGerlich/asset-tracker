import { requirePageAccess } from "@/lib/page-guards";
import Breadcrumb from "@/components/Breadcrumb";
import TCODashboard from "./ui/TCODashboard";

export const metadata = {
  title: "Asset Tracker - TCO Analysis",
  description: "Total Cost of Ownership analysis across asset categories",
};

export default async function Page() {
  await requirePageAccess({});

  return (
    <>
      <Breadcrumb
        options={[
          { label: "Home", href: "/" },
          { label: "TCO Analysis", href: "/tco" },
        ]}
      />
      <TCODashboard />
    </>
  );
}
