import Breadcrumb from "@/components/Breadcrumb";
import { getOrganizationContext } from "@/lib/organization-context";
import AccessoryCategoriesTable from "../../ui/accessoryCategories/AccessoryCategoriesTable";
import { getAccessoryCategories } from "@/lib/data";
import { requireAuth } from "@/lib/auth-guards";

export const metadata = {
  title: "Asset Tracker - Accessory Categories",
  description: "Asset management tool",
};

export default async function Page() {
  await requireAuth();
  const ctx = await getOrganizationContext();
  const categoriesRaw = await getAccessoryCategories();
  const categories = categoriesRaw.map((item) => ({
    ...item,
  }));
  return (
    <div>
      <Breadcrumb
        options={[
          { label: "Home", href: "/" },
          { label: "Accessory Categories", href: "/accessoryCategories" },
        ]}
      />
      <AccessoryCategoriesTable
        items={categories}
        canManage={ctx?.isAdmin ?? false}
      />
    </div>
  );
}
