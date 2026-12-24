import { type NextRequest, NextResponse } from "next/server";
import prisma from "../../../lib/prisma";
import {
  requireApiAuth,
  requireApiAdmin,
  requireNotDemoMode,
  requireWritableOrg,
} from "@/lib/api-auth";
import { apiErrorResponse } from "@/lib/errors";
import {
  createStatusTypeSchema,
  updateStatusTypeSchema,
  uuidSchema,
} from "@/lib/validation";
import { createAuditLog, AUDIT_ACTIONS, AUDIT_ENTITIES } from "@/lib/audit-log";
import { getOrganizationContext } from "@/lib/organization-context";
import { cached, invalidateCacheByPrefix } from "@/lib/cache";
import {
  parsePaginationParams,
  buildPrismaArgs,
  buildPaginatedResponse,
} from "@/lib/pagination";
import { logger } from "@/lib/logger";

const STATUS_TYPE_SORT_FIELDS = ["statustypename"];

export async function GET(req: NextRequest) {
  try {
    // Require authentication to view status types
    await requireApiAuth();
    const orgCtx = await getOrganizationContext();
    const orgId = orgCtx?.organization?.id;

    const searchParams = req.nextUrl.searchParams;

    // If no `page` param, return all results (cached) for backward compatibility
    if (!searchParams.has("page")) {
      const items = await cached(
        `status_types:${orgId ?? "global"}`,
        () =>
          prisma.statusType.findMany({
            where: { organizationId: orgId ?? null },
            orderBy: { statustypename: "asc" },
          }),
        5 * 60 * 1000,
      );
      return NextResponse.json(items, { status: 200 });
    }

    // Paginated path
    const params = parsePaginationParams(searchParams);
    const prismaArgs = buildPrismaArgs(
      params,
      STATUS_TYPE_SORT_FIELDS,
      "statustypeid",
      { statustypename: "asc" },
    );

    const where: Record<string, unknown> = { organizationId: orgId ?? null };

    // Search filter
    if (params.search) {
      where.OR = [
        { statustypename: { contains: params.search, mode: "insensitive" } },
      ];
    }

    const [items, total] = await Promise.all([
      prisma.statusType.findMany({ where, ...prismaArgs }),
      prisma.statusType.count({ where }),
    ]);

    return NextResponse.json(buildPaginatedResponse(items, total, params), {
      status: 200,
    });
  } catch (e) {
    const denied = apiErrorResponse(e);
    if (denied) return denied;
    logger.error("GET /api/statusType error", { error: e });

    return NextResponse.json(
      { error: "Failed to fetch status types" },
      { status: 500 },
    );
  }
}

// POST /api/statusType
export async function POST(req: NextRequest) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;

    // Only admins can create status types
    const admin = await requireApiAdmin();
    await requireWritableOrg(admin);

    const body = await req.json();

    const validationResult = createStatusTypeSchema.safeParse(body);
    if (!validationResult.success) {
      return NextResponse.json(
        {
          error: "Validation failed",
          details: validationResult.error.issues,
        },
        { status: 400 },
      );
    }

    const { statustypename } = validationResult.data;
    const color = validationResult.data.color || null;
    const isDefault = validationResult.data.isDefault ?? false;

    const orgCtx = await getOrganizationContext();
    const orgId = orgCtx?.organization?.id;

    // If setting as default, unset others
    if (isDefault) {
      await prisma.statusType.updateMany({
        where: { isDefault: true, organizationId: orgId ?? null },
        data: { isDefault: false },
      });
    }

    const created = await prisma.statusType.create({
      data: {
        statustypename,
        color,
        isDefault,
        organizationId: orgId ?? null,
      },
    });

    // Invalidate cached status types so subsequent reads reflect the new entry
    await invalidateCacheByPrefix("status_types");

    await createAuditLog({
      userId: admin.id,
      action: AUDIT_ACTIONS.CREATE,
      entity: AUDIT_ENTITIES.STATUS_TYPE,
      entityId: created.statustypeid,
      details: { statustypename },
    });

    return NextResponse.json(created, { status: 201 });
  } catch (e) {
    const denied = apiErrorResponse(e);
    if (denied) return denied;
    logger.error("POST /api/statusType error", { error: e });

    return NextResponse.json(
      { error: "Failed to create status type" },
      { status: 500 },
    );
  }
}

// PUT /api/statusType
export async function PUT(req: NextRequest) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;

    // Only admins can update status types
    const admin = await requireApiAdmin();
    await requireWritableOrg(admin);

    const body = (await req.json()) ?? {};

    const idValidation = uuidSchema.safeParse(body.statustypeid);
    if (!idValidation.success) {
      return NextResponse.json(
        { error: "Invalid status type ID" },
        { status: 400 },
      );
    }

    const dataValidation = updateStatusTypeSchema.safeParse(body);
    if (!dataValidation.success) {
      return NextResponse.json(
        {
          error: "Validation failed",
          details: dataValidation.error.issues,
        },
        { status: 400 },
      );
    }

    const statustypeid = idValidation.data;
    const { statustypename } = dataValidation.data;
    const color = dataValidation.data.color ?? undefined;
    const isDefault = dataValidation.data.isDefault ?? undefined;

    const orgCtx = await getOrganizationContext();
    const orgId = orgCtx?.organization?.id;

    // Verify ownership
    const existing = await prisma.statusType.findFirst({
      where: { statustypeid, organizationId: orgId ?? null },
    });
    if (!existing) {
      return NextResponse.json(
        { error: "Status type not found" },
        { status: 404 },
      );
    }

    // If setting as default, unset others
    if (isDefault) {
      await prisma.statusType.updateMany({
        where: {
          isDefault: true,
          statustypeid: { not: statustypeid },
          organizationId: orgId ?? null,
        },
        data: { isDefault: false },
      });
    }

    const updated = await prisma.statusType.update({
      where: { statustypeid, organizationId: orgId ?? null },
      data: {
        statustypename,
        ...(color !== undefined ? { color } : {}),
        ...(isDefault !== undefined ? { isDefault } : {}),
      },
    });

    // Invalidate cached status types so subsequent reads reflect the update
    await invalidateCacheByPrefix("status_types");

    await createAuditLog({
      userId: admin.id,
      action: AUDIT_ACTIONS.UPDATE,
      entity: AUDIT_ENTITIES.STATUS_TYPE,
      entityId: updated.statustypeid,
      details: { statustypename },
    });

    return NextResponse.json(updated, { status: 200 });
  } catch (e) {
    const denied = apiErrorResponse(e);
    if (denied) return denied;
    logger.error("PUT /api/statusType error", { error: e });

    if (e.code === "P2025") {
      return NextResponse.json(
        { error: "Status type not found" },
        { status: 404 },
      );
    }

    return NextResponse.json(
      { error: "Failed to update status type" },
      { status: 500 },
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;

    // Only admins can delete status types
    const admin = await requireApiAdmin();
    await requireWritableOrg(admin);

    const body = (await req.json()) ?? {};
    const { statustypeid } = body;

    const idValidation = uuidSchema.safeParse(statustypeid);
    if (!idValidation.success) {
      return NextResponse.json(
        { error: "Invalid status type ID" },
        { status: 400 },
      );
    }

    const orgCtx = await getOrganizationContext();
    const orgId = orgCtx?.organization?.id;

    const statusType = await prisma.statusType.findFirst({
      where: { statustypeid, organizationId: orgId ?? null },
      select: { statustypename: true },
    });

    if (!statusType) {
      return NextResponse.json(
        { error: "Status type not found" },
        { status: 404 },
      );
    }

    const [assetRefs, accessoriesRefs, transitionRefs, templateRefs] =
      await Promise.all([
        prisma.asset.count({ where: { statustypeid } }),
        prisma.accessories.count({ where: { statustypeid } }),
        prisma.status_transitions.count({
          where: {
            OR: [{ fromStatusId: statustypeid }, { toStatusId: statustypeid }],
          },
        }),
        prisma.assetTemplate.count({ where: { statustypeid } }),
      ]);

    if (transitionRefs > 0) {
      return NextResponse.json(
        { error: "Cannot delete: status type is used in workflow transitions" },
        { status: 409 },
      );
    }

    const totalRefs = assetRefs + accessoriesRefs + templateRefs;
    if (totalRefs > 0) {
      const details = [
        assetRefs > 0 && `${assetRefs} asset(s)`,
        accessoriesRefs > 0 && `${accessoriesRefs} accessory/ies`,
        templateRefs > 0 && `${templateRefs} asset template(s)`,
      ]
        .filter(Boolean)
        .join(", ");
      return NextResponse.json(
        { error: `Cannot delete: ${details} still reference this status type` },
        { status: 409 },
      );
    }

    await prisma.statusType.delete({
      where: { statustypeid, organizationId: orgId ?? null },
    });

    // Invalidate cached status types so subsequent reads reflect the deletion
    await invalidateCacheByPrefix("status_types");

    await createAuditLog({
      userId: admin.id,
      action: AUDIT_ACTIONS.DELETE,
      entity: AUDIT_ENTITIES.STATUS_TYPE,
      entityId: statustypeid,
      details: { statustypename: statusType.statustypename },
    });

    return NextResponse.json(
      { message: "Status type deleted successfully" },
      { status: 200 },
    );
  } catch (e) {
    const denied = apiErrorResponse(e);
    if (denied) return denied;
    logger.error("DELETE /api/statusType error", { error: e });

    if (e.code === "P2025") {
      return NextResponse.json(
        { error: "Status type not found" },
        { status: 404 },
      );
    }

    return NextResponse.json(
      { error: "Failed to delete status type" },
      { status: 500 },
    );
  }
}

export const dynamic = "force-dynamic";
