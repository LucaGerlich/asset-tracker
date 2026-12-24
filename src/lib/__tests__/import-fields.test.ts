import { describe, expect, it } from "vitest";
import { matchColumns, referencesToChoose } from "@/lib/import-fields";

describe("matchColumns", () => {
  it("matches the headers of the asset export", () => {
    const headers = ["Name", "Asset Tag", "Serial Number", "Specs", "Notes"];

    expect(matchColumns("asset", headers)).toMatchObject({
      assetname: 0,
      assettag: 1,
      serialnumber: 2,
      specs: 3,
      notes: 4,
      mobile: -1,
    });
  });

  it("does not give a column to a second field", () => {
    expect(
      matchColumns("consumable", ["consumablename", "minQuantity"]),
    ).toMatchObject({ minQuantity: 1, quantity: -1 });
  });

  it("matches only whole names without guessing", () => {
    expect(
      matchColumns("asset", ["Asset Name", "Price"], { guess: false }),
    ).toMatchObject({ assetname: 0, purchaseprice: -1 });
  });
});

describe("referencesToChoose", () => {
  const headers = ["consumablename", "manufacturerid", "supplierid"];
  const choose = (...rows: string[][]) =>
    referencesToChoose(
      "consumable",
      headers,
      rows.map((cells) => ({ cells })),
    ).map(({ field, required }) => [field, required]);

  it("requires a default for a reference without a column", () => {
    expect(choose(["a", "m", "s"])).toEqual([
      ["consumablecategorytypeid", true],
    ]);
  });

  it("offers one for a column with an empty or missing cell", () => {
    expect(choose(["a", "m", "s"], ["b", ""])).toEqual([
      ["manufacturerid", false],
      ["supplierid", false],
      ["consumablecategorytypeid", true],
    ]);
  });

  it("offers none for an entity without references", () => {
    expect(referencesToChoose("asset", ["assetname"], [])).toEqual([]);
  });
});
