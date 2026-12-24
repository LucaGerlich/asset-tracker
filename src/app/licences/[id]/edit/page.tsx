import { requirePageAccess } from "@/lib/page-guards";
import { notFound } from "next/navigation";
import LicenceCreateForm from "../../create/ui/LicenceCreateForm";
import {
  getLicenceById,
  getLicenceCategories,
  getManufacturers,
  getSuppliers,
  getUserOptions,
} from "@/lib/data";
import Breadcrumb from "@/components/Breadcrumb";
import { LICENCE_KEY_UNAVAILABLE, presentLicenceRow } from "@/lib/licence-key";

export const metadata = {
  title: "Asset Tracker - Edit Licence",
};

export default async function Page({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  await requirePageAccess({ permission: "license:edit" });

  let licenceRaw, categories, manufacturers, suppliers, users;
  try {
    [licenceRaw, categories, manufacturers, suppliers, users] =
      await Promise.all([
        getLicenceById(id),
        getLicenceCategories(),
        getManufacturers(),
        getSuppliers(),
        getUserOptions(),
      ]);
  } catch {
    notFound();
  }

  // The page needs license:edit, so the full key is shown. A key that cannot
  // be decrypted leaves the field empty and the form explains why.
  const licenceView = presentLicenceRow(licenceRaw, {
    key: true,
    holder: true,
  });
  const keyUnreadable = licenceView.licencekey === LICENCE_KEY_UNAVAILABLE;

  const licence = {
    ...licenceView,
    licencekey: keyUnreadable ? null : licenceView.licencekey,
    keyUnreadable,
    purchaseprice:
      licenceRaw.purchaseprice !== null &&
      licenceRaw.purchaseprice !== undefined
        ? Number(licenceRaw.purchaseprice)
        : null,
    purchasedate: licenceRaw.purchasedate
      ? typeof licenceRaw.purchasedate === "string"
        ? licenceRaw.purchasedate
        : licenceRaw.purchasedate.toISOString()
      : null,
    expirationdate: licenceRaw.expirationdate
      ? typeof licenceRaw.expirationdate === "string"
        ? licenceRaw.expirationdate
        : licenceRaw.expirationdate.toISOString()
      : null,
    creation_date: licenceRaw.creation_date
      ? typeof licenceRaw.creation_date === "string"
        ? licenceRaw.creation_date
        : licenceRaw.creation_date.toISOString()
      : null,
    change_date: licenceRaw.change_date
      ? typeof licenceRaw.change_date === "string"
        ? licenceRaw.change_date
        : licenceRaw.change_date.toISOString()
      : null,
  };

  return (
    <>
      <Breadcrumb
        options={[
          { label: "Home", href: "/" },
          { label: "Licences", href: "/licences" },
          { label: "Edit" },
        ]}
      />
      <LicenceCreateForm
        categories={categories}
        manufacturers={manufacturers}
        suppliers={suppliers}
        users={users}
        initialData={licence}
        mode="edit"
      />
    </>
  );
}
