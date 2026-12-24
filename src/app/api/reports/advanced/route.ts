import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import {
  requireApiAuth,
  requireFeature,
  requireEffectivePermission,
} from "@/lib/api-auth";
import { apiErrorResponse } from "@/lib/errors";
import {
  getOrganizationContext,
  scopeToOrganization,
} from "@/lib/organization-context";
import { logger } from "@/lib/logger";
import { DISPOSAL_STATUSES } from "@/lib/asset-status";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const user = await requireApiAuth();
    await requireEffectivePermission(user, "report:view");
    await requireFeature(user, "advanced_reports");
    const orgCtx = await getOrganizationContext();
    const orgId = orgCtx?.organization?.id;
    const orgScope = scopeToOrganization({}, orgId);

    const now = new Date();
    const twelveMonthsAgo = new Date(now.getFullYear(), now.getMonth() - 11, 1);

    const acquisitionsRaw = await prisma.asset.groupBy({
      by: ["creation_date"],
      where: {
        ...orgScope,
        creation_date: { gte: twelveMonthsAgo },
      },
      _count: { assetid: true },
    });

    const disposedRaw = await prisma.asset.findMany({
      where: {
        ...orgScope,
        statusType: {
          statustypename: { in: [...DISPOSAL_STATUSES] },
        },
        change_date: { gte: twelveMonthsAgo },
      },
      select: {
        change_date: true,
      },
    });

    const lifecycleMap = new Map<
      string,
      { acquisitions: number; disposals: number }
    >();
    for (let i = 0; i < 12; i++) {
      const d = new Date(now.getFullYear(), now.getMonth() - 11 + i, 1);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      lifecycleMap.set(key, { acquisitions: 0, disposals: 0 });
    }

    for (const row of acquisitionsRaw) {
      const d = new Date(row.creation_date);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      if (lifecycleMap.has(key)) {
        lifecycleMap.get(key)!.acquisitions += row._count.assetid;
      }
    }

    for (const row of disposedRaw) {
      if (row.change_date) {
        const d = new Date(row.change_date);
        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
        if (lifecycleMap.has(key)) {
          lifecycleMap.get(key)!.disposals += 1;
        }
      }
    }

    const lifecycle = Array.from(lifecycleMap.entries()).map(
      ([month, data]) => ({
        month,
        acquisitions: data.acquisitions,
        disposals: data.disposals,
      }),
    );

    const assetCosts = await prisma.asset.groupBy({
      by: ["assetcategorytypeid"],
      _sum: { purchaseprice: true },
      where: { ...orgScope, assetcategorytypeid: { not: null } },
    });

    const accessoryCosts = await prisma.accessories.groupBy({
      by: ["accessoriecategorytypeid"],
      _sum: { purchaseprice: true },
      where: orgScope,
    });

    const consumableCosts = await prisma.consumable.groupBy({
      by: ["consumablecategorytypeid"],
      _sum: { purchaseprice: true },
      where: orgScope,
    });

    const licenceCosts = await prisma.licence.groupBy({
      by: ["licencecategorytypeid"],
      _sum: { purchaseprice: true },
      where: orgScope,
    });

    // Fetch category names (only ID and name needed for mapping)
    const assetCategories = await prisma.assetCategoryType.findMany({
      select: { assetcategorytypeid: true, assetcategorytypename: true },
    });
    const accessoryCategories = await prisma.accessorieCategoryType.findMany({
      select: {
        accessoriecategorytypeid: true,
        accessoriecategorytypename: true,
      },
    });
    const consumableCategories = await prisma.consumableCategoryType.findMany({
      select: {
        consumablecategorytypeid: true,
        consumablecategorytypename: true,
      },
    });
    const licenceCategories = await prisma.licenceCategoryType.findMany({
      select: { licencecategorytypeid: true, licencecategorytypename: true },
    });

    const assetCatMap = new Map(
      assetCategories.map((c) => [
        c.assetcategorytypeid,
        c.assetcategorytypename,
      ]),
    );
    const accCatMap = new Map(
      accessoryCategories.map((c) => [
        c.accessoriecategorytypeid,
        c.accessoriecategorytypename,
      ]),
    );
    const conCatMap = new Map(
      consumableCategories.map((c) => [
        c.consumablecategorytypeid,
        c.consumablecategorytypename,
      ]),
    );
    const licCatMap = new Map(
      licenceCategories.map((c) => [
        c.licencecategorytypeid,
        c.licencecategorytypename,
      ]),
    );

    // Collect all unique category names
    const costMap = new Map<
      string,
      {
        assets: number;
        accessories: number;
        consumables: number;
        licences: number;
      }
    >();

    const ensureCategory = (name: string) => {
      if (!costMap.has(name)) {
        costMap.set(name, {
          assets: 0,
          accessories: 0,
          consumables: 0,
          licences: 0,
        });
      }
    };

    for (const row of assetCosts) {
      const name = assetCatMap.get(row.assetcategorytypeid!) || "Unknown";
      ensureCategory(name);
      costMap.get(name)!.assets += Number(row._sum.purchaseprice || 0);
    }

    for (const row of accessoryCosts) {
      const name = accCatMap.get(row.accessoriecategorytypeid) || "Unknown";
      ensureCategory(name);
      costMap.get(name)!.accessories += Number(row._sum.purchaseprice || 0);
    }

    for (const row of consumableCosts) {
      const name = conCatMap.get(row.consumablecategorytypeid) || "Unknown";
      ensureCategory(name);
      costMap.get(name)!.consumables += Number(row._sum.purchaseprice || 0);
    }

    for (const row of licenceCosts) {
      const name = licCatMap.get(row.licencecategorytypeid) || "Unknown";
      ensureCategory(name);
      costMap.get(name)!.licences += Number(row._sum.purchaseprice || 0);
    }

    const costBreakdown = Array.from(costMap.entries()).map(
      ([category, data]) => ({
        category,
        ...data,
      }),
    );

    const locationCounts = await prisma.asset.groupBy({
      by: ["locationid"],
      _count: { assetid: true },
      where: { ...orgScope, locationid: { not: null } },
    });

    const locations = await prisma.location.findMany({
      where: orgScope,
      select: { locationid: true, locationname: true },
      take: 1000,
    });
    const locationNameMap = new Map(
      locations.map((l) => [l.locationid, l.locationname || "Unknown"]),
    );

    const locationDistribution = locationCounts.map((row) => ({
      name: locationNameMap.get(row.locationid!) || "Unknown",
      value: row._count.assetid,
    }));

    const maintenanceRaw = await prisma.maintenance_logs.findMany({
      where: {
        completedAt: { gte: twelveMonthsAgo },
        // maintenance_logs has no organizationId column; scope via the
        // schedule's asset relation.
        maintenance_schedules: { asset: { organizationId: orgId ?? null } },
      },
      select: {
        completedAt: true,
      },
      take: 1000,
    });

    const maintenanceMap = new Map<string, number>();
    for (let i = 0; i < 12; i++) {
      const d = new Date(now.getFullYear(), now.getMonth() - 11 + i, 1);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      maintenanceMap.set(key, 0);
    }

    for (const row of maintenanceRaw) {
      const d = new Date(row.completedAt);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      if (maintenanceMap.has(key)) {
        maintenanceMap.set(key, maintenanceMap.get(key)! + 1);
      }
    }

    const maintenanceTrend = Array.from(maintenanceMap.entries()).map(
      ([month, count]) => ({
        month,
        count,
      }),
    );

    // Both levels are scoped: the settings belong to a category, and the
    // forecast must only add up the caller's own assets.
    const depreciationSettings = await prisma.depreciation_settings.findMany({
      where: { assetCategoryType: orgScope },
      include: {
        assetCategoryType: {
          include: {
            asset: {
              where: orgScope,
              select: {
                assetid: true,
                purchaseprice: true,
                purchasedate: true,
              },
            },
          },
        },
      },
    });

    let currentTotal = 0;
    const yearProjections = new Map<string, number>();

    const currentYear = now.getFullYear();
    for (let y = 0; y <= 3; y++) {
      yearProjections.set(String(currentYear + y), 0);
    }

    for (const setting of depreciationSettings) {
      const usefulLifeYears = setting.usefulLifeYears;
      const salvagePercent = Number(setting.salvagePercent);

      for (const asset of setting.assetCategoryType.asset) {
        const purchasePrice = Number(asset.purchaseprice || 0);
        if (purchasePrice === 0 || !asset.purchasedate) continue;

        const salvageValue = purchasePrice * (salvagePercent / 100);
        const depreciableAmount = purchasePrice - salvageValue;
        const annualDepreciation = depreciableAmount / usefulLifeYears;
        const purchaseDate = new Date(asset.purchasedate);

        for (let y = 0; y <= 3; y++) {
          const targetYear = currentYear + y;
          const yearsElapsed =
            targetYear -
            purchaseDate.getFullYear() +
            (now.getMonth() - purchaseDate.getMonth()) / 12;
          const totalDepreciation = Math.min(
            annualDepreciation * Math.max(yearsElapsed, 0),
            depreciableAmount,
          );
          const currentValue = Math.max(
            purchasePrice - totalDepreciation,
            salvageValue,
          );
          const yearKey = String(targetYear);

          yearProjections.set(
            yearKey,
            (yearProjections.get(yearKey) || 0) + currentValue,
          );
        }
      }
    }

    currentTotal = yearProjections.get(String(currentYear)) || 0;

    const projections = Array.from(yearProjections.entries()).map(
      ([year, value]) => ({
        year,
        value: Math.round(value * 100) / 100,
      }),
    );

    const depreciationForecast = {
      currentTotal: Math.round(currentTotal * 100) / 100,
      projections,
    };

    return NextResponse.json({
      lifecycle,
      costBreakdown,
      locationDistribution,
      maintenanceTrend,
      depreciationForecast,
    });
  } catch (error: unknown) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    logger.error("Advanced reports error", { error });
    return NextResponse.json(
      { error: "Failed to generate advanced reports" },
      { status: 500 },
    );
  }
}
