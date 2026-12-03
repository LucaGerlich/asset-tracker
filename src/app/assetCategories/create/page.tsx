import { requirePageAccess } from "@/lib/page-guards";
import AssetCategoryCreateForm from "./ui/AssetCategoryCreateForm";
import Breadcrumb from "@/components/Breadcrumb";

export const metadata = {
  title: "Asset Tracker - Create Asset Category",
};

export default async function Page() {
  await requirePageAccess({});

  return (
    <>
      <Breadcrumb
        options={[
          { label: "Home", href: "/" },
          { label: "Asset Categories", href: "/assetCategories" },
          { label: "Create" },
        ]}
      />
      <AssetCategoryCreateForm />
    </>
  );
}
