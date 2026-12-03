import { requirePageAccess } from "@/lib/page-guards";
import ManufacturerCreateForm from "./ui/ManufacturerCreateForm";
import Breadcrumb from "@/components/Breadcrumb";

export const metadata = {
  title: "Asset Tracker - Create Manufacturer",
};

export default async function Page() {
  await requirePageAccess({});

  return (
    <>
      <Breadcrumb
        options={[
          { label: "Home", href: "/" },
          { label: "Manufacturers", href: "/manufacturers" },
          { label: "Create Manufacturer" },
        ]}
      />
      <ManufacturerCreateForm />
    </>
  );
}
