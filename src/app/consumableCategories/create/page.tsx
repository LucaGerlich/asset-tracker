import { requirePageAccess } from "@/lib/page-guards";
import ConsumableCategoriesCreateForm from "./ui/ConsumableCategoriesCreateForm";
import Breadcrumb from "@/components/Breadcrumb";

export const metadata = {
  title: "Asset Tracker - Create Consumable Category",
};

export default async function Page() {
  await requirePageAccess({});

  return (
    <>
      <Breadcrumb
        options={[
          { label: "Home", href: "/" },
          { label: "Consumable Categories", href: "/consumableCategories" },
          { label: "Create" },
        ]}
      />
      <ConsumableCategoriesCreateForm />
    </>
  );
}
