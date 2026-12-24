import Breadcrumb from "@/components/Breadcrumb";
import { getOrganizationContext } from "@/lib/organization-context";
import SuppliersTable from "../../ui/suppliers/SuppliersTable";
import { getSuppliers } from "@/lib/data";
import { requireAuth } from "@/lib/auth-guards";

export const metadata = {
  title: "Asset Tracker - Suppliers",
  description: "Asset management tool",
};

export default async function Page() {
  await requireAuth();
  const ctx = await getOrganizationContext();
  const suppliersRaw = await getSuppliers();
  const suppliers = suppliersRaw.map((item) => ({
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
          { label: "Suppliers", href: "/suppliers" },
        ]}
      />
      <SuppliersTable items={suppliers} canManage={ctx?.isAdmin ?? false} />
    </div>
  );
}
