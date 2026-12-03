import { requirePageAccess } from "@/lib/page-guards";
import AccessoryCategoriesCreateForm from "./ui/AccessoryCategoriesCreateForm";
import Breadcrumb from "@/components/Breadcrumb";

export const metadata = {
  title: "Asset Tracker - Create Accessory Category",
};

export default async function Page() {
  await requirePageAccess({});

  return (
    <>
      <Breadcrumb
        options={[
          { label: "Home", href: "/" },
          { label: "Accessory Categories", href: "/accessoryCategories" },
          { label: "Create" },
        ]}
      />
      <AccessoryCategoriesCreateForm />
    </>
  );
}
