import Breadcrumb from "@/components/Breadcrumb";
import { getOrganizationContext } from "@/lib/organization-context";
import ComponentCategoriesTable from "../../ui/componentCategories/ComponentCategoriesTable";
import { getComponentCategories } from "@/lib/data";
import { requireAuth } from "@/lib/auth-guards";

export const metadata = {
  title: "Asset Tracker - Component Categories",
  description: "Asset management tool",
};

export default async function Page() {
  await requireAuth();
  const ctx = await getOrganizationContext();
  const categoriesRaw = await getComponentCategories();
  const categories = categoriesRaw.map((item) => ({
    ...item,
  }));
  return (
    <div>
      <Breadcrumb
        options={[
          { label: "Home", href: "/" },
          { label: "Component Categories", href: "/componentCategories" },
        ]}
      />
      <ComponentCategoriesTable
        items={categories}
        canCreate={ctx?.permissions.has("component:create") ?? false}
        canEdit={ctx?.permissions.has("component:edit") ?? false}
        canDelete={ctx?.permissions.has("component:delete") ?? false}
      />
    </div>
  );
}
