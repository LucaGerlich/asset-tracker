import { describe, it, expect } from "vitest";
import {
  assetDepreciation,
  calculateDepreciation,
  type DepreciationMethod,
} from "@/lib/depreciation";

const YEAR = 365.25 * 24 * 60 * 60 * 1000;
const NOW = new Date("2026-06-30T00:00:00.000Z");
const yearsAgo = (years: number) => new Date(NOW.getTime() - years * YEAR);

const at = (
  method: DepreciationMethod,
  years: number,
  extra: Partial<{ purchasePrice: number; salvagePercent: number }> = {},
) =>
  calculateDepreciation(
    {
      purchasePrice: 1000,
      purchaseDate: yearsAgo(years),
      usefulLifeYears: 5,
      salvagePercent: 10,
      method,
      ...extra,
    },
    NOW,
  );

describe("calculateDepreciation", () => {
  // 1000 over 5 years down to 100.
  it.each([
    // 180 a year.
    ["straight_line", 550],
    // 400, 240, then half of 144.
    ["declining_balance", 288],
    // 900 in fifteenths: 300, 240, then half of 180.
    ["sum_of_years", 370],
  ] as const)("values %s after two and a half years", (method, value) => {
    expect(at(method, 2.5).currentValue).toBeCloseTo(value, 6);
  });

  it.each(["straight_line", "declining_balance", "sum_of_years"] as const)(
    "reaches the salvage value at the end of the useful life with %s",
    (method) => {
      const end = at(method, 5);
      expect(end.currentValue).toBeCloseTo(100, 6);
      expect(end.isFullyDepreciated).toBe(true);
      expect(end.percentDepreciated).toBeCloseTo(100, 6);
      expect(at(method, 12).currentValue).toBeCloseTo(100, 6);
    },
  );

  it("writes down to nothing without a salvage value", () => {
    expect(
      at("declining_balance", 9, { salvagePercent: 0 }).currentValue,
    ).toBeCloseTo(0, 6);
  });

  it("keeps the price when everything is salvage value", () => {
    const result = at("straight_line", 3, { salvagePercent: 100 });
    expect(result.currentValue).toBe(1000);
    expect(result.percentDepreciated).toBe(0);
  });

  it("does not depreciate before the purchase date", () => {
    expect(at("straight_line", -1).currentValue).toBe(1000);
  });
});

describe("assetDepreciation", () => {
  const setting = {
    method: "straight_line",
    usefulLifeYears: 5,
    salvagePercent: "10",
  };
  const asset = {
    purchaseprice: "1000",
    purchasedate: yearsAgo(2.5),
    creation_date: yearsAgo(1),
  };

  it("counts from the purchase date", () => {
    expect(assetDepreciation(asset, setting, NOW)?.currentValue).toBeCloseTo(
      550,
      6,
    );
  });

  it("counts from the creation date without a purchase date", () => {
    expect(
      assetDepreciation({ ...asset, purchasedate: null }, setting, NOW)
        ?.currentValue,
    ).toBeCloseTo(820, 6);
  });

  it.each([
    ["a price", { ...asset, purchaseprice: null }, setting],
    ["a price above zero", { ...asset, purchaseprice: 0 }, setting],
    [
      "any date",
      { ...asset, purchasedate: null, creation_date: null },
      setting,
    ],
    ["a setting", asset, null],
  ])("is nothing without %s", (_what, record, rule) => {
    expect(assetDepreciation(record, rule, NOW)).toBeNull();
  });
});
