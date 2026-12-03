import { requirePageAccess } from "@/lib/page-guards";
import LicenceCategoriesCreateForm from "./ui/LicenceCategoriesCreateForm";
import Breadcrumb from "@/components/Breadcrumb";

export const metadata = {
  title: "Asset Tracker - Create Licence Category",
};

export default async function Page() {
  await requirePageAccess({});

  return (
    <>
      <Breadcrumb
        options={[
          { label: "Home", href: "/" },
          { label: "Licence Categories", href: "/licenceCategories" },
          { label: "Create" },
        ]}
      />
      <LicenceCategoriesCreateForm />
    </>
  );
}
