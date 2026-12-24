import { requirePageAccess } from "@/lib/page-guards";
import prisma from "@/lib/prisma";
import type { ReferenceOptions } from "./ui/ReferenceDefaults";
import { Metadata } from "next";
import Breadcrumb from "@/components/Breadcrumb";
import ImportPageClient from "./ui/ImportPageClient";

export const metadata: Metadata = {
  title: "Asset Tracker - Import",
  description:
    "Bulk import assets, accessories, consumables, licences, users, and locations via CSV",
};

/** What the import form offers as defaults: the organization's own records. */
async function getReferenceOptions(
  organizationId: string | null,
): Promise<ReferenceOptions> {
  const where = { organizationId };
  const [
    manufacturers,
    suppliers,
    statuses,
    locations,
    models,
    accessoryCategories,
    consumableCategories,
    licenceCategories,
  ] = await Promise.all([
    prisma.manufacturer.findMany({
      where,
      orderBy: { manufacturername: "asc" },
    }),
    prisma.supplier.findMany({ where, orderBy: { suppliername: "asc" } }),
    prisma.statusType.findMany({ where, orderBy: { statustypename: "asc" } }),
    prisma.location.findMany({ where, orderBy: { locationname: "asc" } }),
    prisma.model.findMany({ where, orderBy: { modelname: "asc" } }),
    prisma.accessorieCategoryType.findMany({
      where,
      orderBy: { accessoriecategorytypename: "asc" },
    }),
    prisma.consumableCategoryType.findMany({
      where,
      orderBy: { consumablecategorytypename: "asc" },
    }),
    prisma.licenceCategoryType.findMany({
      where,
      orderBy: { licencecategorytypename: "asc" },
    }),
  ]);

  const option = (id: string, name: string | null) => ({
    id,
    name: name || "Unnamed",
  });
  return {
    manufacturerid: manufacturers.map((r) =>
      option(r.manufacturerid, r.manufacturername),
    ),
    supplierid: suppliers.map((r) => option(r.supplierid, r.suppliername)),
    statustypeid: statuses.map((r) => option(r.statustypeid, r.statustypename)),
    locationid: locations.map((r) => option(r.locationid, r.locationname)),
    modelid: models.map((r) => option(r.modelid, r.modelname)),
    accessoriecategorytypeid: accessoryCategories.map((r) =>
      option(r.accessoriecategorytypeid, r.accessoriecategorytypename),
    ),
    consumablecategorytypeid: consumableCategories.map((r) =>
      option(r.consumablecategorytypeid, r.consumablecategorytypename),
    ),
    licencecategorytypeid: licenceCategories.map((r) =>
      option(r.licencecategorytypeid, r.licencecategorytypename),
    ),
  };
}

export default async function ImportPage() {
  const ctx = await requirePageAccess({ permission: "import:execute" });
  const referenceOptions = await getReferenceOptions(
    ctx.organization?.id ?? null,
  );

  return (
    <>
      <Breadcrumb
        options={[
          { label: "Home", href: "/" },
          { label: "Import", href: "/import" },
        ]}
      />
      <ImportPageClient referenceOptions={referenceOptions} />
    </>
  );
}
