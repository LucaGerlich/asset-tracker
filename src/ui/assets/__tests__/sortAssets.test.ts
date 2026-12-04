import { describe, expect, it } from "vitest";
import { sortAssets, type AssetSortLookups } from "../sortAssets";

const lookups: AssetSortLookups = {
  locations: [
    { locationid: "l1", locationname: "Berlin" },
    { locationid: "l2", locationname: "Aachen" },
  ],
  manufacturers: [],
  models: [],
  categories: [],
  status: [],
};

const rows = [
  { assetid: "1", assettag: "LAP-0010", locationid: "l1" },
  { assetid: "2", assettag: "LAP-0002", locationid: "l2" },
  { assetid: "3", assettag: "LAP-0100", locationid: "l1" },
  { assetid: "4", assettag: "LAP-0001", locationid: "l2" },
];

describe("sortAssets", () => {
  it("sorts all rows, so a page cut afterwards is globally ordered", () => {
    const sorted = sortAssets(
      rows,
      { column: "assettag", direction: "ascending" },
      lookups,
    );
    expect(sorted.map((r) => r.assettag)).toEqual([
      "LAP-0001",
      "LAP-0002",
      "LAP-0010",
      "LAP-0100",
    ]);
    // Page 1 of size 2 holds the two smallest tags of the whole list.
    expect(sorted.slice(0, 2).map((r) => r.assetid)).toEqual(["4", "2"]);
  });

  it("sorts descending", () => {
    const sorted = sortAssets(
      rows,
      { column: "assettag", direction: "descending" },
      lookups,
    );
    expect(sorted[0].assettag).toBe("LAP-0100");
  });

  it("sorts a foreign key by the name it shows", () => {
    const sorted = sortAssets(
      rows,
      { column: "locationid", direction: "ascending" },
      lookups,
    );
    expect(sorted.slice(0, 2).map((r) => r.locationid)).toEqual(["l2", "l2"]);
  });

  it("does not change the input", () => {
    const copy = [...rows];
    sortAssets(rows, { column: "assettag", direction: "descending" }, lookups);
    expect(rows).toEqual(copy);
  });
});
