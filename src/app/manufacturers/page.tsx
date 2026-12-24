import Breadcrumb from "@/components/Breadcrumb";
import { getOrganizationContext } from "@/lib/organization-context";
import ManufacturersTable from "../../ui/manufacturers/ManufacturersTable";
import { getManufacturers } from "@/lib/data";
import { requireAuth } from "@/lib/auth-guards";

export const metadata = {
  title: "Asset Tracker - Manufacturers",
  description: "Asset management tool",
};

export default async function Page() {
  await requireAuth();
  const ctx = await getOrganizationContext();
  const manufacturersRaw = await getManufacturers();
  const manufacturers = manufacturersRaw.map((item) => ({
    ...item,
    creation_date: item.creation_date
      ? typeof item.creation_date === "string"
        ? item.creation_date
        : item.creation_date.toISOString()
      : null,
    change_date: item.change_date
      ? typeof item.change_date === "string"
        ? item.change_date
        : item.change_date.toISOString()
      : null,
  }));
  return (
    <div>
      <Breadcrumb
        options={[
          { label: "Home", href: "/" },
          { label: "Manufacturers", href: "/manufacturers" },
        ]}
      />
      <ManufacturersTable
        items={manufacturers}
        canManage={ctx?.isAdmin ?? false}
      />
    </div>
  );
}
