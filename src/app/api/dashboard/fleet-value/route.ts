import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { requireApiAuth, requireEffectivePermission } from "@/lib/api-auth";
import { apiErrorResponse } from "@/lib/errors";
import {
  getOrganizationContext,
  scopeToOrganization,
} from "@/lib/organization-context";
import {
  calculateDepreciation,
  type DepreciationMethod,
} from "@/lib/depreciation";
import { logger } from "@/lib/logger";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const user = await requireApiAuth();
    await requireEffectivePermission(user, "report:view");
    const orgCtx = await getOrganizationContext();
    const orgId = orgCtx?.organization?.id;

    const assets = await prisma.asset.findMany({
      where: scopeToOrganization({ purchaseprice: { not: null } }, orgId),
      select: {
        purchaseprice: true,
        purchasedate: true,
        creation_date: true,
        assetcategorytypeid: true,
      },
    });

    const depSettings = await prisma.depreciation_settings.findMany();
    const settingsMap = new Map(depSettings.map((s) => [s.categoryId, s]));

    let totalPurchaseValue = 0;
    let totalCurrentValue = 0;
    let assetCount = 0;

    for (const asset of assets) {
      const price = Number(asset.purchaseprice);
      if (!price || price <= 0) continue;

      totalPurchaseValue += price;
      assetCount++;

      const settings = asset.assetcategorytypeid
        ? settingsMap.get(asset.assetcategorytypeid)
        : null;

      if (settings && (asset.purchasedate || asset.creation_date)) {
        const result = calculateDepreciation({
          purchasePrice: price,
          purchaseDate: new Date(
            (asset.purchasedate || asset.creation_date) as Date,
          ),
          method: settings.method as DepreciationMethod,
          usefulLifeYears: settings.usefulLifeYears,
          salvagePercent: Number(settings.salvagePercent),
        });
        totalCurrentValue += result.currentValue;
      } else {
        totalCurrentValue += price;
      }
    }

    return NextResponse.json({
      totalPurchaseValue,
      totalCurrentValue,
      totalDepreciation: totalPurchaseValue - totalCurrentValue,
      assetCount,
    });
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    logger.error("GET /api/dashboard/fleet-value error", { error });
    return NextResponse.json(
      { error: "Failed to calculate fleet value" },
      { status: 500 },
    );
  }
}
