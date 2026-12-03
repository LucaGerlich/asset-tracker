import { requirePageAccess } from "@/lib/page-guards";
import ConsumableCreateForm from "./ui/ConsumableCreateForm";
import {
  getConsumableCategories,
  getManufacturers,
  getSuppliers,
} from "@/lib/data";
import Breadcrumb from "@/components/Breadcrumb";

export const metadata = {
  title: "Asset Tracker - Create Consumable",
};

export default async function Page() {
  await requirePageAccess({ permission: "consumable:create" });

  const [categories, manufacturers, suppliers] = await Promise.all([
    getConsumableCategories(),
    getManufacturers(),
    getSuppliers(),
  ]);

  return (
    <>
      <Breadcrumb
        options={[
          { label: "Home", href: "/" },
          { label: "Consumables", href: "/consumables" },
          { label: "Create Consumable" },
        ]}
      />
      <ConsumableCreateForm
        categories={categories}
        manufacturers={manufacturers}
        suppliers={suppliers}
      />
    </>
  );
}
