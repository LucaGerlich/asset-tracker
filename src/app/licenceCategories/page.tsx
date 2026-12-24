import Breadcrumb from "@/components/Breadcrumb";
import { getOrganizationContext } from "@/lib/organization-context";
import LicenceCategoriesTable from "../../ui/licenceCategories/LicenceCategoriesTable";
import { getLicenceCategories } from "@/lib/data";
import { requireAuth } from "@/lib/auth-guards";

export const metadata = {
  title: "Asset Tracker - Licence Categories",
  description: "Asset management tool",
};

export default async function Page() {
  await requireAuth();
  const ctx = await getOrganizationContext();
  const categoriesRaw = await getLicenceCategories();
  const categories = categoriesRaw.map((item) => ({
    ...item,
  }));
  return (
    <div>
      <Breadcrumb
        options={[
          { label: "Home", href: "/" },
          { label: "Licence Categories", href: "/licenceCategories" },
        ]}
      />
      <LicenceCategoriesTable
        items={categories}
        canManage={ctx?.isAdmin ?? false}
      />
    </div>
  );
}
