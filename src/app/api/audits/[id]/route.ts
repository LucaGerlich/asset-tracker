import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import {
  requirePermission,
  requireNotDemoMode,
  requireWritableOrg,
} from "@/lib/api-auth";
import { apiErrorResponse } from "@/lib/errors";
import {
  auditScopeReferences,
  findForeignReference,
  foreignReferenceError,
} from "@/lib/org-references";
import { createAuditLog, AUDIT_ACTIONS, AUDIT_ENTITIES } from "@/lib/audit-log";
import { validateBody, updateAuditCampaignSchema } from "@/lib/validation";
import { invalidateCacheByPrefix } from "@/lib/cache";
import { logger } from "@/lib/logger";
import {
  getOrganizationContext,
  scopeToOrganization,
} from "@/lib/organization-context";

interface RouteParams {
  params: Promise<{ id: string }>;
}

// GET /api/audits/[id]
export async function GET(req: NextRequest, { params }: RouteParams) {
  try {
    await requirePermission("audit_campaign:view");
    const { id } = await params;

    const orgCtx = await getOrganizationContext();
    const orgId = orgCtx?.organization?.id;

    const campaign = await prisma.auditCampaign.findFirst({
      where: scopeToOrganization({ id }, orgId),
      include: {
        creator: { select: { userid: true, firstname: true, lastname: true } },
        auditors: {
          include: {
            user: { select: { userid: true, firstname: true, lastname: true } },
          },
        },
        entries: {
          include: {
            asset: {
              select: { assetid: true, assetname: true, assettag: true },
            },
            auditor: {
              select: { userid: true, firstname: true, lastname: true },
            },
            location: { select: { locationid: true, locationname: true } },
          },
        },
      },
    });

    if (!campaign) {
      return NextResponse.json(
        { error: "Audit campaign not found" },
        { status: 404 },
      );
    }

    // Compute summary stats
    const summary = {
      total: campaign.entries.length,
      found: campaign.entries.filter((e) => e.status === "found").length,
      missing: campaign.entries.filter((e) => e.status === "missing").length,
      moved: campaign.entries.filter((e) => e.status === "moved").length,
      unscanned: campaign.entries.filter((e) => e.status === "unscanned")
        .length,
    };

    return NextResponse.json({ ...campaign, summary }, { status: 200 });
  } catch (e: any) {
    const denied = apiErrorResponse(e);
    if (denied) return denied;
    logger.error("GET /api/audits/[id] error", { error: e });
    return NextResponse.json(
      { error: "Failed to fetch audit campaign" },
      { status: 500 },
    );
  }
}

// PUT /api/audits/[id]
export async function PUT(req: NextRequest, { params }: RouteParams) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;
    const authUser = await requirePermission("audit_campaign:edit");
    await requireWritableOrg(authUser);
    const { id } = await params;

    const orgCtx = await getOrganizationContext();
    const orgId = orgCtx?.organization?.id;

    // Verify campaign belongs to caller's org before updating
    const existing = await prisma.auditCampaign.findFirst({
      where: scopeToOrganization({ id }, orgId),
    });
    if (!existing) {
      return NextResponse.json(
        { error: "Audit campaign not found" },
        { status: 404 },
      );
    }

    if (existing.status === "completed") {
      return NextResponse.json(
        { error: "A completed campaign can no longer be changed" },
        { status: 409 },
      );
    }

    const body = await req.json();
    const validated = validateBody(updateAuditCampaignSchema, body);
    if (validated instanceof NextResponse) return validated;

    const updateData: Record<string, unknown> = {};
    if (validated.name !== undefined) updateData.name = validated.name;
    if (validated.description !== undefined)
      updateData.description = validated.description;
    if (validated.dueDate !== undefined) {
      updateData.dueDate = validated.dueDate
        ? new Date(validated.dueDate)
        : null;
    }
    if (validated.scopeType !== undefined)
      updateData.scopeType = validated.scopeType;
    if (validated.scopeId !== undefined) updateData.scopeId = validated.scopeId;

    // Check the scope the campaign ends up with, not only the fields sent.
    const foreign = await findForeignReference(
      orgId,
      auditScopeReferences(
        validated.scopeType ?? existing.scopeType,
        validated.scopeId !== undefined ? validated.scopeId : existing.scopeId,
      ),
    );
    if (foreign) {
      return NextResponse.json(foreignReferenceError(foreign), {
        status: 400,
      });
    }

    const updated = await prisma.auditCampaign.update({
      where: { id, organizationId: orgId ?? null },
      data: updateData,
    });

    await createAuditLog({
      userId: authUser.id,
      action: AUDIT_ACTIONS.UPDATE,
      entity: AUDIT_ENTITIES.AUDIT_CAMPAIGN,
      entityId: updated.id,
      details: { name: updated.name },
    });

    await invalidateCacheByPrefix("audit_campaigns_all").catch(() => {});

    return NextResponse.json(updated, { status: 200 });
  } catch (e: any) {
    const denied = apiErrorResponse(e);
    if (denied) return denied;
    logger.error("PUT /api/audits/[id] error", { error: e });
    if (e.code === "P2025") {
      return NextResponse.json(
        { error: "Audit campaign not found" },
        { status: 404 },
      );
    }
    return NextResponse.json(
      { error: "Failed to update audit campaign" },
      { status: 500 },
    );
  }
}

// DELETE /api/audits/[id]
export async function DELETE(req: NextRequest, { params }: RouteParams) {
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
      select: { id: true, name: true },
    });

    if (!campaign) {
      return NextResponse.json(
        { error: "Audit campaign not found" },
        { status: 404 },
      );
    }

    await prisma.auditCampaign.delete({ where: { id } });

    await createAuditLog({
      userId: authUser.id,
      action: AUDIT_ACTIONS.DELETE,
      entity: AUDIT_ENTITIES.AUDIT_CAMPAIGN,
      entityId: id,
      details: { name: campaign.name },
    });

    await invalidateCacheByPrefix("audit_campaigns_all").catch(() => {});

    return NextResponse.json(
      { message: "Audit campaign deleted successfully" },
      { status: 200 },
    );
  } catch (e: any) {
    const denied = apiErrorResponse(e);
    if (denied) return denied;
    logger.error("DELETE /api/audits/[id] error", { error: e });
    return NextResponse.json(
      { error: "Failed to delete audit campaign" },
      { status: 500 },
    );
  }
}

export const dynamic = "force-dynamic";
