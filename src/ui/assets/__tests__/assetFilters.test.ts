import { describe, expect, it } from "vitest";
import {
  EMPTY_ASSET_FILTERS,
  filterAssets,
  hasActiveFilters,
  resolveStatusIds,
} from "@/ui/assets/assetFilters";

const statusTypes = [
  { statustypeid: "s-active", statustypename: "Active" },
  { statustypeid: "s-lost", statustypename: "Lost/Stolen" },
  { statustypeid: "s-repair", statustypename: "Out for Repair" },
  { statustypeid: "s-retired", statustypename: "Retired" },
];

const asset = (id: string, over: Record<string, string | null> = {}) => ({
  assetid: id,
  assetname: `Asset ${id}`,
  assettag: `T-${id}`,
  serialnumber: `SN${id}`,
  statustypeid: "s-active",
  assetcategorytypeid: "c-laptop",
  locationid: "l-vienna",
  manufacturerid: "m-lenovo",
  modelid: "mo-t14",
  ...over,
});

const assets = [
  asset("1"),
  asset("2", { statustypeid: "s-retired", locationid: "l-stuttgart" }),
  asset("3", {
    assetcategorytypeid: "c-printer",
    manufacturerid: "m-brother",
    modelid: "mo-hl",
  }),
];
const userAssets = [{ assetid: "1" }];
const ids = (list: { assetid: string }[]) => list.map((a) => a.assetid);

describe("filterAssets", () => {
  it("returns everything without filters", () => {
    expect(ids(filterAssets(assets, EMPTY_ASSET_FILTERS, userAssets))).toEqual([
      "1",
      "2",
      "3",
    ]);
  });

  it("filters by any status, including ones outside the old fixed list", () => {
    const f = { ...EMPTY_ASSET_FILTERS, statusIds: ["s-retired"] };
    expect(ids(filterAssets(assets, f, userAssets))).toEqual(["2"]);
  });

  it.each([
    ["categoryId", "c-printer", ["3"]],
    ["locationId", "l-stuttgart", ["2"]],
    ["manufacturerId", "m-brother", ["3"]],
    ["modelId", "mo-t14", ["1", "2"]],
  ] as const)("filters by %s", (key, value, expected) => {
    const f = { ...EMPTY_ASSET_FILTERS, [key]: value };
    expect(ids(filterAssets(assets, f, userAssets))).toEqual(expected);
  });

  it("splits assigned and unassigned assets", () => {
    expect(
      ids(
        filterAssets(
          assets,
          { ...EMPTY_ASSET_FILTERS, assignment: "assigned" },
          userAssets,
        ),
      ),
    ).toEqual(["1"]);
    expect(
      ids(
        filterAssets(
          assets,
          { ...EMPTY_ASSET_FILTERS, assignment: "unassigned" },
          userAssets,
        ),
      ),
    ).toEqual(["2", "3"]);
  });

  it("combines filters with the search", () => {
    const f = {
      ...EMPTY_ASSET_FILTERS,
      search: "asset",
      manufacturerId: "m-lenovo",
      locationId: "l-vienna",
    };
    expect(ids(filterAssets(assets, f, userAssets))).toEqual(["1"]);
  });
});

describe("resolveStatusIds", () => {
  it("keeps known ids and drops unknown values", () => {
    expect(resolveStatusIds(["s-lost", "nope"], statusTypes)).toEqual([
      "s-lost",
    ]);
  });

  it("maps the old name-based values to ids", () => {
    expect(resolveStatusIds(["active", "lost", "repair"], statusTypes)).toEqual(
      ["s-active", "s-lost", "s-repair"],
    );
  });
});

describe("hasActiveFilters", () => {
  it("ignores the search and reports any other filter", () => {
    expect(hasActiveFilters({ ...EMPTY_ASSET_FILTERS, search: "x" })).toBe(
      false,
    );
    expect(hasActiveFilters({ ...EMPTY_ASSET_FILTERS, modelId: "mo-hl" })).toBe(
      true,
    );
  });
});
