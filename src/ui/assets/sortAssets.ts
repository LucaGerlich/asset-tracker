export interface AssetSortDescriptor {
  column: string;
  direction: string;
}

export interface AssetSortLookups {
  locations: { locationid: string; locationname: string }[];
  manufacturers: { manufacturerid: string; manufacturername: string }[];
  models: { modelid: string; modelname: string }[];
  categories: { assetcategorytypeid: string; assetcategorytypename: string }[];
  status: { statustypeid: string; statustypename: string }[];
}

const DATE_COLUMNS = new Set([
  "creation_date",
  "change_date",
  "purchasedate",
  "warrantyExpires",
]);
const BOOLEAN_COLUMNS = new Set(["mobile", "requestable"]);

function nameMap<T>(
  rows: T[],
  idKey: keyof T,
  nameKey: keyof T,
): Map<unknown, string> {
  return new Map(rows.map((row) => [row[idKey], String(row[nameKey] ?? "")]));
}

type SortValue = string | number;

/**
 * Sort rows by the chosen column. Foreign-key columns sort by the name they
 * display. Call this on the full filtered list before cutting a page, so the
 * order holds across pages. Returns a new array; the input is not changed.
 */
export function sortAssets<T extends object>(
  rows: readonly T[],
  descriptor: AssetSortDescriptor,
  lookups: AssetSortLookups,
): T[] {
  const { column, direction } = descriptor;
  const byName: Record<string, Map<unknown, string>> = {
    locationid: nameMap(lookups.locations, "locationid", "locationname"),
    manufacturerid: nameMap(
      lookups.manufacturers,
      "manufacturerid",
      "manufacturername",
    ),
    modelid: nameMap(lookups.models, "modelid", "modelname"),
    assetcategorytypeid: nameMap(
      lookups.categories,
      "assetcategorytypeid",
      "assetcategorytypename",
    ),
    statustypeid: nameMap(lookups.status, "statustypeid", "statustypename"),
  };

  const valueOf = (row: T): SortValue => {
    const raw = (row as Record<string, unknown>)[column];
    const names = byName[column];
    if (names) return names.get(raw) ?? "";
    if (DATE_COLUMNS.has(column)) {
      return raw ? new Date(raw as string | number | Date).getTime() : 0;
    }
    if (BOOLEAN_COLUMNS.has(column)) return raw ? 1 : 0;
    if (typeof raw === "number") return raw;
    return raw ? String(raw) : "";
  };

  const sign = direction === "descending" ? -1 : 1;
  return [...rows].sort((a, b) => {
    const first = valueOf(a);
    const second = valueOf(b);
    const cmp =
      typeof first === "number" && typeof second === "number"
        ? first - second
        : String(first).localeCompare(String(second), undefined, {
            numeric: true,
            sensitivity: "base",
          });
    return sign * cmp;
  });
}
