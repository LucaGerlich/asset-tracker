import { matchesAssetSearch } from "@/ui/assets/assetSearch";

export type AssignmentFilter = "all" | "assigned" | "unassigned";

export interface AssetFilters {
  search: string;
  /** Empty means every status. */
  statusIds: string[];
  /** "" means no filter for the single-value fields. */
  categoryId: string;
  locationId: string;
  manufacturerId: string;
  modelId: string;
  assignment: AssignmentFilter;
}

export const EMPTY_ASSET_FILTERS: AssetFilters = {
  search: "",
  statusIds: [],
  categoryId: "",
  locationId: "",
  manufacturerId: "",
  modelId: "",
  assignment: "all",
};

interface FilterableAsset {
  assetid: string;
  assetname?: string | null;
  assettag?: string | null;
  serialnumber?: string | null;
  statustypeid?: string | null;
  assetcategorytypeid?: string | null;
  locationid?: string | null;
  manufacturerid?: string | null;
  modelid?: string | null;
}

interface StatusType {
  statustypeid: string;
  statustypename: string;
}

const matchesId = (value: string | null | undefined, wanted: string) =>
  !wanted || value === wanted;

export function filterAssets<T extends FilterableAsset>(
  assets: readonly T[],
  filters: AssetFilters,
  userAssets: readonly { assetid: string }[],
): T[] {
  const assigned =
    filters.assignment === "all"
      ? null
      : new Set(userAssets.map((ua) => ua.assetid));
  const statuses =
    filters.statusIds.length > 0 ? new Set(filters.statusIds) : null;

  return assets.filter(
    (asset) =>
      (!filters.search || matchesAssetSearch(asset, filters.search)) &&
      (!statuses || statuses.has(asset.statustypeid ?? "")) &&
      matchesId(asset.assetcategorytypeid, filters.categoryId) &&
      matchesId(asset.locationid, filters.locationId) &&
      matchesId(asset.manufacturerid, filters.manufacturerId) &&
      matchesId(asset.modelid, filters.modelId) &&
      (!assigned ||
        assigned.has(asset.assetid) === (filters.assignment === "assigned")),
  );
}

/**
 * Turns status filter values from the URL or a saved view into status ids.
 * Before 0.20.15 the values were lower-case name fragments ("active", "lost",
 * "repair"); those are matched against the names, anything else is dropped.
 */
export function resolveStatusIds(
  values: readonly string[],
  statusTypes: readonly StatusType[],
): string[] {
  const ids = new Set(statusTypes.map((s) => s.statustypeid));
  const resolved = values.flatMap((value) => {
    if (ids.has(value)) return [value];
    const legacy = value.toLowerCase();
    const match = statusTypes.find((s) =>
      s.statustypename.toLowerCase().includes(legacy),
    );
    return match ? [match.statustypeid] : [];
  });
  return [...new Set(resolved)];
}

/** True when anything besides the search narrows the list. */
export function hasActiveFilters(filters: AssetFilters): boolean {
  return (
    filters.statusIds.length > 0 ||
    Boolean(
      filters.categoryId ||
      filters.locationId ||
      filters.manufacturerId ||
      filters.modelId,
    ) ||
    filters.assignment !== "all"
  );
}
