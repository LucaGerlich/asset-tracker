import { requirePageAccess } from "@/lib/page-guards";
import SupplierCreateForm from "./ui/SupplierCreateForm";
import Breadcrumb from "@/components/Breadcrumb";

export const metadata = {
  title: "Asset Tracker - Create Supplier",
};

export default async function Page() {
  await requirePageAccess({});

  return (
    <>
      <Breadcrumb
        options={[
          { label: "Home", href: "/" },
          { label: "Suppliers", href: "/suppliers" },
          { label: "Create Supplier" },
        ]}
      />
      <SupplierCreateForm />
    </>
  );
}
