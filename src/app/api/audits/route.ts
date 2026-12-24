import { NextResponse } from "next/server";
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
import {
  validateBody,
  createAuditCampaignSchema,
  idSchema,
} from "@/lib/validation";
import { triggerWebhook } from "@/lib/webhooks";
import { notifyIntegrations } from "@/lib/integrations/slack-teams";
import { logger, logCatchError } from "@/lib/logger";
import { invalidateCacheByPrefix } from "@/lib/cache";
import {
  getOrganizationContext,
  scopeToOrganization,
} from "@/lib/organization-context";
import {
  parsePaginationParams,
  buildPrismaArgs,
  buildPaginatedResponse,
} from "@/lib/pagination";

const AUDIT_SORT_FIELDS = ["name", "status", "createdAt"];

export async function GET(req: Request) {
  try {
    await requirePermission("audit_campaign:view");
    const orgCtx = await getOrganizationContext();
    const orgId = orgCtx?.organization?.id;

    const { searchParams } = new URL(req.url);

    if (!searchParams.has("page")) {
      const where = scopeToOrganization({}, orgId);
      const items = await prisma.auditCampaign.findMany({
        where,
        orderBy: { createdAt: "desc" },
        include: {
          creator: {
            select: { userid: true, firstname: true, lastname: true },
          },
          _count: { select: { entries: true, auditors: true } },
        },
      });
      return NextResponse.json(items, { status: 200 });
    }

    const params = parsePaginationParams(searchParams);
    const prismaArgs = buildPrismaArgs(params, AUDIT_SORT_FIELDS, "id", {
      createdAt: "desc",
    });
    const where: Record<string, unknown> = scopeToOrganization({}, orgId);

    if (params.search) {
      where.name = { contains: params.search, mode: "insensitive" };
    }

    const [items, total] = await Promise.all([
      prisma.auditCampaign.findMany({
        where,
        ...prismaArgs,
        include: {
          creator: {
            select: { userid: true, firstname: true, lastname: true },
          },
          _count: { select: { entries: true, auditors: true } },
        },
      }),
      prisma.auditCampaign.count({ where }),
    ]);

    return NextResponse.json(buildPaginatedResponse(items, total, params), {
      status: 200,
    });
  } catch (e: any) {
    const denied = apiErrorResponse(e);
    if (denied) return denied;
    logger.error("GET /api/audits error", { error: e });
    return NextResponse.json(
      { error: "Failed to fetch audit campaigns" },
      { status: 500 },
    );
  }
}

// POST /api/audits
export async function POST(req: Request) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;
    const authUser = await requirePermission("audit_campaign:create");
    await requireWritableOrg(authUser);

    const body = await req.json();
    const validated = validateBody(createAuditCampaignSchema, body);
    if (validated instanceof NextResponse) return validated;

    const { name, description, dueDate, scopeType, scopeId, auditorIds } =
      validated;

    const orgCtx = await getOrganizationContext();
    const orgId = orgCtx?.organization?.id;

    const foreign = await findForeignReference(orgId, {
      user: auditorIds,
      ...auditScopeReferences(scopeType, scopeId),
    });
    if (foreign) {
      return NextResponse.json(foreignReferenceError(foreign), {
        status: 400,
      });
    }

    const campaign = await prisma.$transaction(async (tx) => {
      const created = await tx.auditCampaign.create({
        data: {
          name,
          description: description ?? null,
          dueDate: dueDate ? new Date(dueDate) : null,
          scopeType,
          scopeId: scopeId ?? null,
          createdBy: authUser.id,
          organizationId: orgId ?? null,
        },
      });

      if (auditorIds?.length) {
        await tx.auditCampaignAuditor.createMany({
          data: auditorIds.map((userId: string) => ({
            campaignId: created.id,
            userId,
          })),
        });
      }

      return created;
    });

    await createAuditLog({
      userId: authUser.id,
      action: AUDIT_ACTIONS.CREATE,
      entity: AUDIT_ENTITIES.AUDIT_CAMPAIGN,
      entityId: campaign.id,
      details: { name },
    });

    triggerWebhook(
      "audit.campaign_created",
      {
        campaignId: campaign.id,
        campaignName: campaign.name,
      },
      campaign.organizationId,
    ).catch(() => {});
    notifyIntegrations("audit.campaign_created", {
      campaignName: campaign.name,
    }).catch(logCatchError("Integration notification failed"));

    await invalidateCacheByPrefix("audit_campaigns_all").catch(() => {});

    return NextResponse.json(campaign, { status: 201 });
  } catch (e: any) {
    const denied = apiErrorResponse(e);
    if (denied) return denied;
    logger.error("POST /api/audits error", { error: e });
    return NextResponse.json(
      { error: "Failed to create audit campaign" },
      { status: 500 },
    );
  }
}

export async function DELETE(req: Request) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;
    const authUser = await requirePermission("audit_campaign:edit");
    await requireWritableOrg(authUser);
    const orgCtx = await getOrganizationContext();
    const orgId = orgCtx?.organization?.id;

    const data = validateBody(idSchema, await req.json());
    if (data instanceof NextResponse) return data;
    const { id } = data;

    // Scope the lookup so foreign-org campaigns read as "not found".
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

    await prisma.auditCampaign.delete({
      where: scopeToOrganization({ id: campaign.id }, orgId),
    });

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
    logger.error("DELETE /api/audits error", { error: e });
    return NextResponse.json(
      { error: "Failed to delete audit campaign" },
      { status: 500 },
    );
  }
}

export const dynamic = "force-dynamic";
