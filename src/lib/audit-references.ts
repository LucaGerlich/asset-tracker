import prisma from "@/lib/prisma";
import { changeSides } from "@/lib/audit-change";

type Names = Map<string, string | null>;
type Where = (
  ids: string[],
  organizationId: string | null,
) => Promise<[string, string | null][]>;

/** The reference columns of an asset: what to call each and where its name is. */
const ASSET_REFERENCES: Record<string, { field: string; names: Where }> = {
  statustypeid: {
    field: "status",
    names: async (ids, organizationId) =>
      (
        await prisma.statusType.findMany({
          where: { statustypeid: { in: ids }, organizationId },
        })
      ).map((r) => [r.statustypeid, r.statustypename]),
  },
  modelid: {
    field: "model",
    names: async (ids, organizationId) =>
      (
        await prisma.model.findMany({
          where: { modelid: { in: ids }, organizationId },
        })
      ).map((r) => [r.modelid, r.modelname]),
  },
  locationid: {
    field: "location",
    names: async (ids, organizationId) =>
      (
        await prisma.location.findMany({
          where: { locationid: { in: ids }, organizationId },
        })
      ).map((r) => [r.locationid, r.locationname]),
  },
  supplierid: {
    field: "supplier",
    names: async (ids, organizationId) =>
      (
        await prisma.supplier.findMany({
          where: { supplierid: { in: ids }, organizationId },
        })
      ).map((r) => [r.supplierid, r.suppliername]),
  },
  manufacturerid: {
    field: "manufacturer",
    names: async (ids, organizationId) =>
      (
        await prisma.manufacturer.findMany({
          where: { manufacturerid: { in: ids }, organizationId },
        })
      ).map((r) => [r.manufacturerid, r.manufacturername]),
  },
  assetcategorytypeid: {
    field: "category",
    names: async (ids, organizationId) =>
      (
        await prisma.assetCategoryType.findMany({
          where: { assetcategorytypeid: { in: ids }, organizationId },
        })
      ).map((r) => [r.assetcategorytypeid, r.assetcategorytypename]),
  },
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
 * Asset history entries store references by id. Returns copies that name them,
 * for display only: the stored entry keeps the ids, which a revert writes back.
 */
export async function nameAssetReferences<T extends { details: string | null }>(
  entries: T[],
  organizationId: string | null,
): Promise<T[]> {
  const parsed = entries.map((entry) => parseChanges(entry.details));

  const names = new Map<string, Names>();
  await Promise.all(
    Object.entries(ASSET_REFERENCES).map(async ([column, reference]) => {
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
        return [
          ASSET_REFERENCES[column].field,
          { from: name(from), to: name(to) },
        ];
      }),
    );
    return { ...entry, details: JSON.stringify({ ...p.parsed, changes }) };
  });
}
