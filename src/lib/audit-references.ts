import prisma from "@/lib/prisma";
import { changeSides } from "@/lib/audit-change";

type Names = Map<string, string | null>;
type Where = (
  ids: string[],
  organizationId: string | null,
) => Promise<[string, string | null][]>;

interface Reference {
  /** What the history calls the column. */
  field: string;
  names: Where;
}

const statusNames: Where = async (ids, organizationId) =>
  (
    await prisma.statusType.findMany({
      where: { statustypeid: { in: ids }, organizationId },
    })
  ).map((r) => [r.statustypeid, r.statustypename]);

const modelNames: Where = async (ids, organizationId) =>
  (
    await prisma.model.findMany({
      where: { modelid: { in: ids }, organizationId },
    })
  ).map((r) => [r.modelid, r.modelname]);

const locationNames: Where = async (ids, organizationId) =>
  (
    await prisma.location.findMany({
      where: { locationid: { in: ids }, organizationId },
    })
  ).map((r) => [r.locationid, r.locationname]);

const supplierNames: Where = async (ids, organizationId) =>
  (
    await prisma.supplier.findMany({
      where: { supplierid: { in: ids }, organizationId },
    })
  ).map((r) => [r.supplierid, r.suppliername]);

const manufacturerNames: Where = async (ids, organizationId) =>
  (
    await prisma.manufacturer.findMany({
      where: { manufacturerid: { in: ids }, organizationId },
    })
  ).map((r) => [r.manufacturerid, r.manufacturername]);

const assetCategoryNames: Where = async (ids, organizationId) =>
  (
    await prisma.assetCategoryType.findMany({
      where: { assetcategorytypeid: { in: ids }, organizationId },
    })
  ).map((r) => [r.assetcategorytypeid, r.assetcategorytypename]);

const accessoryCategoryNames: Where = async (ids, organizationId) =>
  (
    await prisma.accessorieCategoryType.findMany({
      where: { accessoriecategorytypeid: { in: ids }, organizationId },
    })
  ).map((r) => [r.accessoriecategorytypeid, r.accessoriecategorytypename]);

const licenceCategoryNames: Where = async (ids, organizationId) =>
  (
    await prisma.licenceCategoryType.findMany({
      where: { licencecategorytypeid: { in: ids }, organizationId },
    })
  ).map((r) => [r.licencecategorytypeid, r.licencecategorytypename]);

const consumableCategoryNames: Where = async (ids, organizationId) =>
  (
    await prisma.consumableCategoryType.findMany({
      where: { consumablecategorytypeid: { in: ids }, organizationId },
    })
  ).map((r) => [r.consumablecategorytypeid, r.consumablecategorytypename]);

const componentCategoryNames: Where = async (ids, organizationId) =>
  (
    await prisma.componentCategory.findMany({
      where: { id: { in: ids }, organizationId },
    })
  ).map((r) => [r.id, r.name]);

const userNames: Where = async (ids, organizationId) =>
  (
    await prisma.user.findMany({
      where: { userid: { in: ids }, organizationId },
      select: { userid: true, firstname: true, lastname: true },
    })
  ).map((r) => [r.userid, `${r.firstname} ${r.lastname}`]);

/**
 * The reference columns of assets, accessories, licences, consumables and
 * components.
 */
const REFERENCES: Record<string, Reference> = {
  statustypeid: { field: "status", names: statusNames },
  modelid: { field: "model", names: modelNames },
  locationid: { field: "location", names: locationNames },
  locationId: { field: "location", names: locationNames },
  supplierid: { field: "supplier", names: supplierNames },
  supplierId: { field: "supplier", names: supplierNames },
  manufacturerid: { field: "manufacturer", names: manufacturerNames },
  manufacturerId: { field: "manufacturer", names: manufacturerNames },
  assetcategorytypeid: { field: "category", names: assetCategoryNames },
  accessoriecategorytypeid: {
    field: "category",
    names: accessoryCategoryNames,
  },
  licencecategorytypeid: { field: "category", names: licenceCategoryNames },
  consumablecategorytypeid: {
    field: "category",
    names: consumableCategoryNames,
  },
  categoryId: { field: "category", names: componentCategoryNames },
  licenceduserid: { field: "assigned user", names: userNames },
};

function parseChanges(details: string | null) {
  if (!details) return null;
  try {
    const parsed: { changes?: Record<string, unknown> } = JSON.parse(details);
    return parsed?.changes ? { parsed, changes: parsed.changes } : null;
  } catch {
    return null;
  }
}

/**
 * History entries store references by id. Returns copies that name them,
 * for display only: the stored entry keeps the ids, which a revert writes back.
 */
export async function nameReferences<T extends { details: string | null }>(
  entries: T[],
  organizationId: string | null,
): Promise<T[]> {
  const parsed = entries.map((entry) => parseChanges(entry.details));

  const names = new Map<string, Names>();
  await Promise.all(
    Object.entries(REFERENCES).map(async ([column, reference]) => {
      const ids = parsed.flatMap((p) => {
        if (!p || !(column in p.changes)) return [];
        const { from, to } = changeSides(p.changes[column]);
        return [from, to].filter((id) => typeof id === "string");
      });
      if (ids.length === 0) return;
      const found = await reference.names([...new Set(ids)], organizationId);
      names.set(column, new Map(found));
    }),
  );

  return entries.map((entry, index) => {
    const p = parsed[index];
    if (!p || !Object.keys(p.changes).some((key) => names.has(key))) {
      return entry;
    }
    const changes = Object.fromEntries(
      Object.entries(p.changes).map(([column, change]) => {
        const known = names.get(column);
        if (!known) return [column, change];
        const name = (id: unknown) =>
          typeof id === "string" ? (known.get(id) ?? "Deleted record") : null;
        const { from, to } = changeSides(change);
        return [REFERENCES[column].field, { from: name(from), to: name(to) }];
      }),
    );
    return { ...entry, details: JSON.stringify({ ...p.parsed, changes }) };
  });
}
