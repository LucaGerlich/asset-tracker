import { requirePageAccess } from "@/lib/page-guards";
import ComponentCreateForm from "./ui/ComponentCreateForm";
import {
  getComponentCategories,
  getLocationOptions,
  getManufacturers,
  getSuppliers,
} from "@/lib/data";
import Breadcrumb from "@/components/Breadcrumb";

export const metadata = {
  title: "Asset Tracker - Create Component",
};

export default async function Page() {
  await requirePageAccess({ permission: "component:create" });

  const [categories, manufacturers, suppliers, locations] = await Promise.all([
    getComponentCategories(),
    getManufacturers(),
    getSuppliers(),
    getLocationOptions(),
  ]);

  return (
    <>
      <Breadcrumb
        options={[
          { label: "Home", href: "/" },
          { label: "Components", href: "/components" },
          { label: "Create Component" },
        ]}
      />
      <ComponentCreateForm
        categories={categories}
        manufacturers={manufacturers}
        suppliers={suppliers}
        locations={locations}
      />
    </>
  );
}
