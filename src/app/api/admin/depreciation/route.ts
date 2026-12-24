import { NextRequest, NextResponse } from "next/server";
import {
  requireApiAdmin,
  requireNotDemoMode,
  requireWritableOrg,
} from "@/lib/api-auth";
import { isUniqueViolation } from "@/lib/asset-duplicate";
import { apiErrorResponse } from "@/lib/errors";
import { createAuditLog, AUDIT_ACTIONS, AUDIT_ENTITIES } from "@/lib/audit-log";
import { invalidateCacheByPrefix } from "@/lib/cache";
import { logger } from "@/lib/logger";
import { getOrganizationContext } from "@/lib/organization-context";
import prisma from "@/lib/prisma";
import { saveDepreciationSettingsSchema } from "@/lib/validation";

// PUT /api/admin/depreciation
// Set or change the depreciation of one asset category. The settings carry no
// organization of their own: it is the category's.
export async function PUT(request: NextRequest) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;

    const admin = await requireApiAdmin();
    await requireWritableOrg(admin);

    const parsed = saveDepreciationSettingsSchema.safeParse(
      await request.json(),
    );
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: parsed.error.issues.map((i) => `${i.message}.`).join(" "),
        },
        { status: 400 },
      );
    }
    const { categoryId, ...settings } = parsed.data;

    const orgId = (await getOrganizationContext())?.organization?.id;
    const category = orgId
      ? await prisma.assetCategoryType.findFirst({
          where: { assetcategorytypeid: categoryId, organizationId: orgId },
          select: { assetcategorytypeid: true },
        })
      : null;
    if (!category) {
      return NextResponse.json(
        { error: "Asset category not found" },
        { status: 404 },
      );
    }

    const data = { ...settings, updatedAt: new Date() };
    const save = () =>
      prisma.depreciation_settings.upsert({
        where: {
          categoryId: category.assetcategorytypeid,
          assetCategoryType: { organizationId: orgId },
        },
        create: { ...data, categoryId: category.assetcategorytypeid },
        update: data,
      });
    // With the organization filter Prisma reads first and then writes, so of two
    // parallel first saves one finds the other's row only on a second run.
    const saved = await save().catch((error: unknown) => {
      if (isUniqueViolation(error)) return save();
      throw error;
    });

    await Promise.all([
      invalidateCacheByPrefix("tco_dashboard"),
      invalidateCacheByPrefix("health_score_dashboard"),
    ]);
    await createAuditLog({
      userId: admin.id,
      action: AUDIT_ACTIONS.UPDATE,
      entity: AUDIT_ENTITIES.DEPRECIATION_SETTINGS,
      entityId: saved.id,
      details: { categoryId, ...settings },
    });

    return NextResponse.json(saved, { status: 200 });
  } catch (e) {
    const denied = apiErrorResponse(e);
    if (denied) return denied;
    logger.error("PUT /api/admin/depreciation error", { error: e });

    return NextResponse.json(
      { error: "Failed to save depreciation settings" },
      { status: 500 },
    );
  }
}

export const dynamic = "force-dynamic";
