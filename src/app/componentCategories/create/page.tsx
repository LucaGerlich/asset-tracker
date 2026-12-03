import { requirePageAccess } from "@/lib/page-guards";
import ComponentCategoryCreateForm from "./ui/ComponentCategoryCreateForm";
import Breadcrumb from "@/components/Breadcrumb";

export const metadata = {
  title: "Asset Tracker - Create Component Category",
};

export default async function Page() {
  await requirePageAccess({ permission: "component:create" });

  return (
    <>
      <Breadcrumb
        options={[
          { label: "Home", href: "/" },
          { label: "Component Categories", href: "/componentCategories" },
          { label: "Create" },
        ]}
      />
      <ComponentCategoryCreateForm />
    </>
  );
}
