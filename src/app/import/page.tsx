import { requirePageAccess } from "@/lib/page-guards";
import { Metadata } from "next";
import Breadcrumb from "@/components/Breadcrumb";
import ImportPageClient from "./ui/ImportPageClient";

export const metadata: Metadata = {
  title: "Asset Tracker - Import",
  description:
    "Bulk import assets, accessories, consumables, licences, users, and locations via CSV",
};

export default async function ImportPage() {
  await requirePageAccess({ permission: "import:execute" });

  return (
    <>
      <Breadcrumb
        options={[
          { label: "Home", href: "/" },
          { label: "Import", href: "/import" },
        ]}
      />
      <ImportPageClient />
    </>
  );
}
