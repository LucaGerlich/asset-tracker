import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { requireApiAdmin } from "@/lib/api-auth";
import { auditScope } from "@/lib/audit-scope";
import { apiErrorResponse } from "@/lib/errors";
import { getGDPRSettings } from "@/lib/gdpr-settings";
import { logger } from "@/lib/logger";

/** What the audit log calls the kinds of item counted in the total. */
const INVENTORY_ENTITIES = [
  "asset",
  "accessory",
  "license",
  "licence",
  "consumable",
];

/**
 * GET /api/admin/compliance
 * Returns compliance status data for SOX/HIPAA reporting dashboard.
 */
export async function GET() {
  try {
    const admin = await requireApiAdmin();
    const organizationId = admin.organizationId;
    if (!organizationId) {
      return NextResponse.json(
        { error: "Organization context required" },
        { status: 403 },
      );
    }

    const [totalUsers, adminUsers, mfaEnabledUsers] = await Promise.all([
      prisma.user.count({ where: { organizationId } }),
      prisma.user.count({ where: { organizationId, isadmin: true } }),
      prisma.user.count({
        where: { organizationId, twoFactorEnabled: true },
      }),
    ]);

    const ninetyDaysAgo = new Date();
    ninetyDaysAgo.setDate(ninetyDaysAgo.getDate() - 90);

    const [
      totalAssets,
      totalAccessories,
      totalLicences,
      totalConsumables,
      auditedEntitiesRaw,
      totalAuditLogs,
      lastAuditLogEntry,
    ] = await Promise.all([
      prisma.asset.count({ where: { organizationId } }),
      prisma.accessories.count({ where: { organizationId } }),
      prisma.licence.count({ where: { organizationId } }),
      prisma.consumable.count({ where: { organizationId } }),
      prisma.audit_logs.findMany({
        where: {
          ...auditScope(organizationId),
          createdAt: { gte: ninetyDaysAgo },
          entity: { in: INVENTORY_ENTITIES },
          entityId: { not: null },
        },
        select: { entityId: true },
        distinct: ["entityId"],
      }),
      prisma.audit_logs.count({ where: auditScope(organizationId) }),
      prisma.audit_logs.findFirst({
        where: auditScope(organizationId),
        orderBy: { createdAt: "desc" },
        select: { createdAt: true },
      }),
    ]);

    const totalEntities =
      totalAssets + totalAccessories + totalLicences + totalConsumables;
    // Only items that are still in the inventory count as covered.
    const ids = auditedEntitiesRaw.flatMap((row) => row.entityId ?? []);
    const covered = await Promise.all([
      prisma.asset.count({ where: { organizationId, assetid: { in: ids } } }),
      prisma.accessories.count({
        where: { organizationId, accessorieid: { in: ids } },
      }),
      prisma.licence.count({
        where: { organizationId, licenceid: { in: ids } },
      }),
      prisma.consumable.count({
        where: { organizationId, consumableid: { in: ids } },
      }),
    ]);
    const auditedEntityCount = covered.reduce((sum, count) => sum + count, 0);

    const gdprSettings = await getGDPRSettings();
    const gdprConfigured = gdprSettings.updatedAt !== null;

    const statusCounts = await prisma.asset.groupBy({
      by: ["statustypeid"],
      where: { organizationId },
      _count: { assetid: true },
    });

    // Look up status type names for the grouped results
    const statusTypeIds = statusCounts
      .map((sc) => sc.statustypeid)
      .filter((id): id is string => id !== null);

    const statusTypes =
      statusTypeIds.length > 0
        ? await prisma.statusType.findMany({
            where: { statustypeid: { in: statusTypeIds } },
            select: { statustypeid: true, statustypename: true },
          })
        : [];

    const statusMap = new Map(
      statusTypes.map((st) => [st.statustypeid, st.statustypename]),
    );

    // Determine active vs retired counts
    let activeAssets = 0;
    let retiredAssets = 0;
    for (const sc of statusCounts) {
      const name = sc.statustypeid
        ? statusMap.get(sc.statustypeid)?.toLowerCase()
        : null;
      if (name === "active" || name === "available" || name === "deployed") {
        activeAssets += sc._count.assetid;
      } else if (
        name === "retired" ||
        name === "disposed" ||
        name === "archived"
      ) {
        retiredAssets += sc._count.assetid;
      }
    }

    return NextResponse.json({
      accessControl: {
        totalUsers,
        adminUsers,
        regularUsers: totalUsers - adminUsers,
        mfaEnabledUsers,
      },
      auditCoverage: {
        totalEntities,
        auditedEntities: auditedEntityCount,
        coveragePercent:
          totalEntities > 0
            ? Math.round((auditedEntityCount / totalEntities) * 100)
            : 0,
        totalAuditLogs,
        lastActivityDate: lastAuditLogEntry?.createdAt ?? null,
      },
      dataRetention: {
        gdprConfigured,
        auditLogRetentionDays: gdprSettings.auditLogRetentionDays,
        lastUpdated: gdprSettings.updatedAt,
      },
      assetInventory: {
        totalAssets,
        activeAssets,
        retiredAssets,
        otherAssets: totalAssets - activeAssets - retiredAssets,
      },
    });
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    logger.error("GET /api/admin/compliance error", { error });
    return NextResponse.json(
      { error: "Failed to fetch compliance data" },
      { status: 500 },
    );
  }
}

export const dynamic = "force-dynamic";
