import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import {
  requirePermission,
  requireNotDemoMode,
  requireWritableOrg,
} from "@/lib/api-auth";
import { apiErrorResponse } from "@/lib/errors";
import { invalidateCacheByPrefix } from "@/lib/cache";
import { createAuditLog, AUDIT_ACTIONS, AUDIT_ENTITIES } from "@/lib/audit-log";
import { triggerWebhook } from "@/lib/webhooks";
import { notifyIntegrations } from "@/lib/integrations/slack-teams";
import {
  getOrganizationContext,
  scopeToOrganization,
} from "@/lib/organization-context";
import { logger, logCatchError } from "@/lib/logger";

interface RouteParams {
  params: Promise<{ id: string }>;
}

// POST /api/audits/[id]/complete — Complete an active campaign
export async function POST(req: NextRequest, { params }: RouteParams) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;
    const authUser = await requirePermission("audit_campaign:edit");
    await requireWritableOrg(authUser);
    const { id } = await params;

    const orgCtx = await getOrganizationContext();
    const orgId = orgCtx?.organization?.id;

    const campaign = await prisma.auditCampaign.findFirst({
      where: scopeToOrganization({ id }, orgId),
      include: { entries: true },
    });

    if (!campaign) {
      return NextResponse.json(
        { error: "Audit campaign not found" },
        { status: 404 },
      );
    }

    if (campaign.status !== "active") {
      return NextResponse.json(
        { error: "Only active campaigns can be completed" },
        { status: 400 },
      );
    }

    // Claimed by its status: a campaign is completed once, and what nobody
    // scanned by then counts as missing.
    const updated = await prisma.$transaction(async (tx) => {
      const claimed = await tx.auditCampaign.updateMany({
        where: {
          id: campaign.id,
          organizationId: orgId ?? null,
          status: "active",
        },
        data: { status: "completed", completedAt: new Date() },
      });
      if (claimed.count !== 1) return null;
      await tx.auditEntry.updateMany({
        where: { campaignId: campaign.id, status: "unscanned" },
        data: { status: "missing" },
      });
      // From now on the campaign shows the copies, so they are brought up to
      // date: an asset may have been renamed since it was copied.
      const entries = await tx.auditEntry.findMany({
        where: { campaignId: campaign.id, assetId: { not: null } },
        select: {
          id: true,
          assetName: true,
          assetTag: true,
          asset: { select: { assetname: true, assettag: true } },
        },
      });
      for (const { id: entryId, asset, assetName, assetTag } of entries) {
        if (
          !asset ||
          (asset.assetname === assetName && asset.assettag === assetTag)
        ) {
          continue;
        }
        await tx.auditEntry.update({
          where: { id: entryId },
          data: { assetName: asset.assetname, assetTag: asset.assettag },
        });
      }
      return tx.auditCampaign.findFirstOrThrow({
        where: { id: campaign.id },
        include: { entries: true },
      });
    });

    if (!updated) {
      return NextResponse.json(
        { error: "Only active campaigns can be completed" },
        { status: 400 },
      );
    }

    await invalidateCacheByPrefix("audit_campaigns_all").catch(() => {});

    // Summary stats
    const total = updated.entries.length;
    const found = updated.entries.filter((e) => e.status === "found").length;
    const missing = updated.entries.filter(
      (e) => e.status === "missing",
    ).length;
    const moved = updated.entries.filter((e) => e.status === "moved").length;
    const unscanned = updated.entries.filter(
      (e) => e.status === "unscanned",
    ).length;

    await createAuditLog({
      userId: authUser.id,
      action: AUDIT_ACTIONS.UPDATE,
      entity: AUDIT_ENTITIES.AUDIT_CAMPAIGN,
      entityId: id,
      details: { action: "completed", total, found, missing, moved, unscanned },
    });

    triggerWebhook(
      "audit.campaign_completed",
      {
        campaignId: id,
        campaignName: campaign.name,
        total,
        found,
        missing,
      },
      campaign.organizationId,
    ).catch(() => {});
    notifyIntegrations("audit.campaign_completed", {
      campaignName: campaign.name,
      found,
      total,
    }).catch(logCatchError("Integration notification failed"));

    return NextResponse.json(
      {
        ...updated,
        entries: undefined,
        summary: { total, found, missing, moved, unscanned },
      },
      { status: 200 },
    );
  } catch (e: any) {
    const denied = apiErrorResponse(e);
    if (denied) return denied;
    logger.error("POST /api/audits/[id]/complete error", { error: e });
    return NextResponse.json(
      { error: "Failed to complete audit campaign" },
      { status: 500 },
    );
  }
}

export const dynamic = "force-dynamic";
