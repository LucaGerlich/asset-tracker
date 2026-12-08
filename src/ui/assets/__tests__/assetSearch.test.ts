import { describe, expect, it } from "vitest";
import { matchesAssetSearch } from "../assetSearch";

const asset = {
  assetname: "MacBook",
  assettag: "A-1",
  serialnumber: "J7NJG21K9P",
};

describe("matchesAssetSearch", () => {
  it("matches name, tag and serial parts case-insensitively", () => {
    expect(matchesAssetSearch(asset, "macb")).toBe(true);
    expect(matchesAssetSearch(asset, "a-1")).toBe(true);
    expect(matchesAssetSearch(asset, "k9p")).toBe(true);
  });

  it("matches an Apple serial scanned with the leading S", () => {
    expect(matchesAssetSearch(asset, "SJ7NJG21K9P")).toBe(true);
    expect(
      matchesAssetSearch({ serialnumber: "C02XK1ABJG5H" }, "SC02XK1ABJG5H"),
    ).toBe(true);
  });

  it("does not drop the S for other lengths or other letters", () => {
    expect(
      matchesAssetSearch({ serialnumber: "J7NJG21K9" }, "SJ7NJG21K9"),
    ).toBe(false);
    expect(matchesAssetSearch(asset, "XJ7NJG21K9P")).toBe(false);
    expect(matchesAssetSearch({ serialnumber: null }, "SJ7NJG21K9P")).toBe(
      false,
    );
  });
});
