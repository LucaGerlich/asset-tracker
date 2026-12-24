// @vitest-environment happy-dom
import { createElement } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import ReportsPage from "@/app/reports/ui/ReportsPage";

afterEach(cleanup);

const data = {
  summary: {
    totalAssets: 0,
    totalUsers: 0,
    totalAccessories: 0,
    totalLicenses: 0,
    totalConsumables: 0,
    totalAssetValue: 0,
    assignedAssets: 0,
    unassignedAssets: 0,
    expiringLicenses: 0,
    lowStockConsumables: 0,
  },
  charts: {
    assetsByStatus: [],
    assetsByCategory: [],
    assetsByLocation: [],
    assetsByManufacturer: [],
    monthlyAcquisitions: [],
    utilization: [],
  },
  rawData: { assets: [] },
};

const page = (canExport: boolean) =>
  createElement(ReportsPage, {
    data,
    warrantyAssets: [],
    depreciationAssets: [],
    features: [],
    billingEnabled: false,
    canExport,
  });

describe("reports export buttons", () => {
  it.each([
    [true, 3],
    [false, 0],
  ])("with the right to export %s: %i buttons", (canExport, count) => {
    render(page(canExport));

    expect(
      screen.queryAllByRole("button", { name: /CSV|Excel|PDF/ }),
    ).toHaveLength(count);
  });
});
