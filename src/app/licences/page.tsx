import { Suspense } from "react";
import Breadcrumb from "@/components/Breadcrumb";
import LicencesTable from "../../ui/licences/LicencesTable";
import {
  getLicences,
  getLicenceCategories,
  getManufacturers,
  getSuppliers,
} from "@/lib/data";
import { getOrganizationContext } from "@/lib/organization-context";
import { canViewLicenceKey, presentLicenceRow } from "@/lib/licence-key";
import { auth } from "@/lib/auth";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import prisma from "@/lib/prisma";
import { seatLicenceIds } from "@/lib/licence-seats";

export const metadata = {
  title: "Asset Tracker - Licences",
  description: "Asset management tool",
};

export default async function Page() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user) {
    redirect("/login");
  }
  const [licencesRaw, categories, manufacturers, suppliers] = await Promise.all(
    [getLicences(), getLicenceCategories(), getManufacturers(), getSuppliers()],
  );

  // Self-service restriction: non-admin users only see licences assigned to them
  let ctx;
  try {
    ctx = await getOrganizationContext();
  } catch {
    /* non-admin context resolution is optional */
  }
  const isAdmin = ctx?.isAdmin ?? false;

  let filteredLicences = licencesRaw;
  if (!isAdmin && ctx?.userId) {
    const seatIds = await seatLicenceIds(prisma, ctx.userId);
    filteredLicences = licencesRaw.filter(
      (l) =>
        l.licenceduserid === ctx.userId ||
        seatIds.includes(l.licenceid) ||
        (l.requestable && !l.licenceduserid),
    );
  }

  // The cache holds rows as stored (key encrypted); present them per caller.
  const canViewKey = ctx ? canViewLicenceKey(ctx) : false;
  const licences = filteredLicences.map((row) => {
    const item = presentLicenceRow(row, canViewKey);
    return {
      ...item,
      purchaseprice:
        item.purchaseprice !== null && item.purchaseprice !== undefined
          ? Number(item.purchaseprice)
          : null,
      purchasedate: item.purchasedate
        ? typeof item.purchasedate === "string"
          ? item.purchasedate
          : item.purchasedate.toISOString()
        : null,
      expirationdate: item.expirationdate
        ? typeof item.expirationdate === "string"
          ? item.expirationdate
          : item.expirationdate.toISOString()
        : null,
      creation_date: item.creation_date
        ? typeof item.creation_date === "string"
          ? item.creation_date
          : item.creation_date.toISOString()
        : null,
      change_date: item.change_date
        ? typeof item.change_date === "string"
          ? item.change_date
          : item.change_date.toISOString()
        : null,
    };
  });

  return (
    <div>
      <Breadcrumb
        options={[
          { label: "Home", href: "/" },
          { label: "Licences", href: "/licences" },
        ]}
      />
      <Suspense fallback={null}>
        <LicencesTable
          items={licences}
          categories={categories}
          manufacturers={manufacturers}
          suppliers={suppliers}
          isAdmin={isAdmin}
          canCreate={ctx?.permissions.has("license:create") ?? false}
          canEdit={ctx?.permissions.has("license:edit") ?? false}
          canDelete={ctx?.permissions.has("license:delete") ?? false}
        />
      </Suspense>
    </div>
  );
}
