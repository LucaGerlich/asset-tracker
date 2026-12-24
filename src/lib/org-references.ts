import prisma from "./prisma";

/**
 * Org-scoped models that write bodies reference by id, with their Prisma
 * delegate and primary key. Delegate names must match the Prisma client.
 */
const REFERENCE_MODELS = {
  manufacturer: { delegate: "manufacturer", idField: "manufacturerid" },
  supplier: { delegate: "supplier", idField: "supplierid" },
  location: { delegate: "location", idField: "locationid" },
  model: { delegate: "model", idField: "modelid" },
  statusType: { delegate: "statusType", idField: "statustypeid" },
  assetCategory: {
    delegate: "assetCategoryType",
    idField: "assetcategorytypeid",
  },
  accessoryCategory: {
    delegate: "accessorieCategoryType",
    idField: "accessoriecategorytypeid",
  },
  consumableCategory: {
    delegate: "consumableCategoryType",
    idField: "consumablecategorytypeid",
  },
  licenceCategory: {
    delegate: "licenceCategoryType",
    idField: "licencecategorytypeid",
  },
  componentCategory: { delegate: "componentCategory", idField: "id" },
  department: { delegate: "department", idField: "id" },
  user: { delegate: "user", idField: "userid" },
  asset: { delegate: "asset", idField: "assetid" },
  accessory: { delegate: "accessories", idField: "accessorieid" },
  licence: { delegate: "licence", idField: "licenceid" },
  component: { delegate: "component", idField: "id" },
} as const;

export type ReferenceKind = keyof typeof REFERENCE_MODELS;

/** Human-readable names for error messages. */
const REFERENCE_LABELS: Record<ReferenceKind, string> = {
  manufacturer: "Manufacturer",
  supplier: "Supplier",
  location: "Location",
  model: "Model",
  statusType: "Status",
  assetCategory: "Asset category",
  accessoryCategory: "Accessory category",
  consumableCategory: "Consumable category",
  licenceCategory: "Licence category",
  componentCategory: "Component category",
  department: "Department",
  user: "User",
  asset: "Asset",
  accessory: "Accessory",
  licence: "Licence",
  component: "Component",
};

interface ReferenceDelegate {
  findMany: (args: Record<string, unknown>) => Promise<unknown[]>;
}

/**
 * Returns the first kind whose referenced id(s) do not belong to the caller's
 * organization, or null when every reference is in scope. Absent, null and
 * empty values are skipped so optional fields stay optional. Fails closed: an
 * org-less caller only matches org-less rows, like scopeToOrganization().
 */
export async function findForeignReference(
  organizationId: string | null | undefined,
  refs: Partial<Record<ReferenceKind, string | string[] | null | undefined>>,
): Promise<ReferenceKind | null> {
  for (const [kind, value] of Object.entries(refs) as [
    ReferenceKind,
    string | string[] | null | undefined,
  ][]) {
    const ids = [...new Set<unknown>([value ?? []].flat())].filter(
      (id) => id !== null && id !== undefined && id !== "",
    );
    if (ids.length === 0) continue;
    if (ids.some((id) => typeof id !== "string")) return kind;

    const { delegate, idField } = REFERENCE_MODELS[kind];
    const model = prisma[delegate] as unknown as ReferenceDelegate;
    const found = await model.findMany({
      where: { [idField]: { in: ids }, organizationId: organizationId ?? null },
      select: { [idField]: true },
    });
    if (found.length !== ids.length) return kind;
  }
  return null;
}

/** The reference columns shared by assets and asset templates. */
export function assetReferences(
  data: Record<string, unknown>,
): Partial<Record<ReferenceKind, string | null>> {
  // A value that is not a string is passed on, so findForeignReference refuses it.
  const pick = (field: string) => (data[field] ?? null) as string | null;
  return {
    model: pick("modelid"),
    assetCategory: pick("assetcategorytypeid"),
    statusType: pick("statustypeid"),
    supplier: pick("supplierid"),
    location: pick("locationid"),
    manufacturer: pick("manufacturerid"),
  };
}

/** Kit item entity types and the reference kind each one points at. */
const KIT_ITEM_KINDS: Record<string, ReferenceKind> = {
  asset_category: "assetCategory",
  accessory: "accessory",
  licence: "licence",
  component: "component",
};

/** The ids a kit's items reference, grouped by kind. */
export function kitItemReferences(
  items: { entityType: string; entityId: string }[] | null | undefined,
): Partial<Record<ReferenceKind, string[]>> {
  const refs: Partial<Record<ReferenceKind, string[]>> = {};
  for (const { entityType, entityId } of items ?? []) {
    const kind = KIT_ITEM_KINDS[entityType];
    if (kind) refs[kind] = [...(refs[kind] ?? []), entityId];
  }
  return refs;
}

/** The reference an audit campaign's scope points at, if any. */
export function auditScopeReferences(
  scopeType: string | null | undefined,
  scopeId: string | null | undefined,
): Partial<Record<ReferenceKind, string | null | undefined>> {
  if (scopeType === "location") return { location: scopeId };
  if (scopeType === "category") return { assetCategory: scopeId };
  return {};
}

/** 400 body for a foreign reference, matching tickets/[id] and team/invite. */
export function foreignReferenceError(kind: ReferenceKind): { error: string } {
  return { error: `${REFERENCE_LABELS[kind]} not found in your organization` };
}
