import { describe, expect, it } from "vitest";
import { matchColumns } from "@/lib/import-fields";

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
