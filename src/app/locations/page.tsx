import Breadcrumb from "@/components/Breadcrumb";
import { getOrganizationContext } from "@/lib/organization-context";
import LocationsTable from "../../ui/locations/LocationsTable";
import { getLocation } from "@/lib/data";
import { requireAuth } from "@/lib/auth-guards";

export const metadata = {
  title: "Asset Tracker - Locations",
  description: "Asset management tool",
};

export default async function Page() {
  await requireAuth();
  const ctx = await getOrganizationContext();
  const locations = await getLocation();
  return (
    <div>
      <Breadcrumb
        options={[
          { label: "Home", href: "/" },
          { label: "Locations", href: "/locations" },
        ]}
      />
      <LocationsTable items={locations} canManage={ctx?.isAdmin ?? false} />
    </div>
  );
}
