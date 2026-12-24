import { requirePageAccess } from "@/lib/page-guards";
import LicenceCreateForm from "./ui/LicenceCreateForm";
import {
  getLicenceCategories,
  getManufacturers,
  getSuppliers,
  getUserOptions,
} from "@/lib/data";
import Breadcrumb from "@/components/Breadcrumb";

export const metadata = {
  title: "Asset Tracker - Create Licence",
};

export default async function Page() {
  await requirePageAccess({ permission: "license:create" });

  const [categories, manufacturers, suppliers, users] = await Promise.all([
    getLicenceCategories(),
    getManufacturers(),
    getSuppliers(),
    getUserOptions(),
  ]);

  return (
    <>
      <Breadcrumb
        options={[
          { label: "Home", href: "/" },
          { label: "Licences", href: "/licences" },
          { label: "Create Licence" },
        ]}
      />
      <LicenceCreateForm
        categories={categories}
        manufacturers={manufacturers}
        suppliers={suppliers}
        users={users}
      />
    </>
  );
}
