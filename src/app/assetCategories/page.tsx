import Breadcrumb from "@/components/Breadcrumb";
import { getOrganizationContext } from "@/lib/organization-context";
import AssetCategoriesTable from "../../ui/assetCategories/AssetCategoriesTable";
import { getCategories } from "@/lib/data";
import { requireAuth } from "@/lib/auth-guards";

export const metadata = {
  title: "Asset Tracker - Asset Categories",
  description: "Asset management tool",
};

export default async function Page() {
  await requireAuth();
  const ctx = await getOrganizationContext();
  const categoriesRaw = await getCategories();
  const categories = categoriesRaw.map((item) => ({
    ...item,
  }));
  return (
    <div>
      <Breadcrumb
        options={[
          { label: "Home", href: "/" },
          { label: "Asset Categories", href: "/assetCategories" },
        ]}
      />
      <AssetCategoriesTable
        items={categories}
        canManage={ctx?.isAdmin ?? false}
      />
    </div>
  );
}
