import Breadcrumb from "@/components/Breadcrumb";
import { getOrganizationContext } from "@/lib/organization-context";
import ConsumableCategoriesTable from "../../ui/consumableCategories/ConsumableCategoriesTable";
import { getConsumableCategories } from "@/lib/data";
import { requireAuth } from "@/lib/auth-guards";

export const metadata = {
  title: "Asset Tracker - Consumable Categories",
  description: "Asset management tool",
};

export default async function Page() {
  await requireAuth();
  const ctx = await getOrganizationContext();
  const categoriesRaw = await getConsumableCategories();
  const categories = categoriesRaw.map((item) => ({
    ...item,
  }));
  return (
    <div>
      <Breadcrumb
        options={[
          { label: "Home", href: "/" },
          { label: "Consumable Categories", href: "/consumableCategories" },
        ]}
      />
      <ConsumableCategoriesTable
        items={categories}
        canManage={ctx?.isAdmin ?? false}
      />
    </div>
  );
}
