import { type NextRequest, NextResponse } from "next/server";
import { invalidateCacheByPrefix } from "@/lib/cache";
import prisma from "../../../lib/prisma";
import { Prisma } from "@prisma/client";
import {
  requireApiAuth,
  requireApiAdmin,
  requireNotDemoMode,
  requireWritableOrg,
} from "@/lib/api-auth";
import { apiErrorResponse } from "@/lib/errors";
import {
  createAssetCategoryTypeSchema,
  updateAssetCategoryTypeSchema,
  deleteAssetCategoryTypeSchema,
  uuidSchema,
  validateBody,
} from "@/lib/validation";
import { createAuditLog, AUDIT_ACTIONS, AUDIT_ENTITIES } from "@/lib/audit-log";
import { getOrganizationContext } from "@/lib/organization-context";
import {
  parsePaginationParams,
  buildPrismaArgs,
  buildPaginatedResponse,
} from "@/lib/pagination";
import { logger } from "@/lib/logger";

const ASSET_CATEGORY_SORT_FIELDS = ["assetcategorytypename"];

export async function GET(req: NextRequest) {
  try {
    // Require authentication to view asset categories
    await requireApiAuth();
    const orgCtx = await getOrganizationContext();
    const orgId = orgCtx?.organization?.id;

    const searchParams = req.nextUrl.searchParams;

    // If no `page` param, return all results for backward compatibility
    if (!searchParams.has("page")) {
      const items = await prisma.assetCategoryType.findMany({
        where: { organizationId: orgId ?? null },
        orderBy: { assetcategorytypename: "asc" },
      });
      return NextResponse.json(items, { status: 200 });
    }

    // Paginated path
    const params = parsePaginationParams(searchParams);
    const prismaArgs = buildPrismaArgs(
      params,
      ASSET_CATEGORY_SORT_FIELDS,
      "assetcategorytypeid",
      { assetcategorytypename: "asc" },
    );

    const where: Record<string, unknown> = { organizationId: orgId ?? null };

    // Search filter
    if (params.search) {
      where.OR = [
        {
          assetcategorytypename: {
            contains: params.search,
            mode: "insensitive",
          },
        },
      ];
    }

    const [items, total] = await Promise.all([
      prisma.assetCategoryType.findMany({ where, ...prismaArgs }),
      prisma.assetCategoryType.count({ where }),
    ]);

    return NextResponse.json(buildPaginatedResponse(items, total, params), {
      status: 200,
    });
  } catch (e) {
    const denied = apiErrorResponse(e);
    if (denied) return denied;
    logger.error("GET /api/assetCategory error", { error: e });

    return NextResponse.json(
      { error: "Failed to fetch asset categories" },
      { status: 500 },
    );
  }
}

// POST /api/assetCategory
export async function POST(req: NextRequest) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;
    // Only admins can create asset categories
    const admin = await requireApiAdmin();
    await requireWritableOrg(admin);

    const body = await req.json();

    const validationResult = createAssetCategoryTypeSchema.safeParse(body);
    if (!validationResult.success) {
      return NextResponse.json(
        {
          error: "Validation failed",
          details: validationResult.error.issues,
        },
        { status: 400 },
      );
    }

    const { assetcategorytypename } = validationResult.data;

    const orgCtx = await getOrganizationContext();
    const orgId = orgCtx?.organization?.id;

    const created = await prisma.assetCategoryType.create({
      data: {
        assetcategorytypename,
        organizationId: orgId ?? null,
      } as Prisma.assetCategoryTypeUncheckedCreateInput,
    });

    await createAuditLog({
      userId: admin.id,
      action: AUDIT_ACTIONS.CREATE,
      entity: AUDIT_ENTITIES.ASSET_CATEGORY,
      entityId: created.assetcategorytypeid,
      details: { assetcategorytypename },
    });

    await invalidateCacheByPrefix("categories").catch(() => {});

    return NextResponse.json(created, { status: 201 });
  } catch (e) {
    const denied = apiErrorResponse(e);
    if (denied) return denied;
    logger.error("POST /api/assetCategory error", { error: e });

    return NextResponse.json(
      { error: "Failed to create asset category" },
      { status: 500 },
    );
  }
}

// PUT /api/assetCategory
export async function PUT(req: NextRequest) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;
    // Only admins can update asset categories
    const admin = await requireApiAdmin();
    await requireWritableOrg(admin);

    const body = (await req.json()) ?? {};

    const idValidation = uuidSchema.safeParse(body.assetcategorytypeid);
    if (!idValidation.success) {
      return NextResponse.json(
        { error: "Invalid asset category ID" },
        { status: 400 },
      );
    }

    const dataValidation = updateAssetCategoryTypeSchema.safeParse(body);
    if (!dataValidation.success) {
      return NextResponse.json(
        {
          error: "Validation failed",
          details: dataValidation.error.issues,
        },
        { status: 400 },
      );
    }

    const { assetcategorytypeid, assetcategorytypename } = body;

    const orgCtx = await getOrganizationContext();
    const orgId = orgCtx?.organization?.id;

    // Verify ownership
    const existing = await prisma.assetCategoryType.findFirst({
      where: { assetcategorytypeid, organizationId: orgId ?? null },
    });
    if (!existing) {
      return NextResponse.json(
        { error: "Asset category not found" },
        { status: 404 },
      );
    }

    const updated = await prisma.assetCategoryType.update({
      where: { assetcategorytypeid },
      data: {
        assetcategorytypename,
      },
    });

    await createAuditLog({
      userId: admin.id,
      action: AUDIT_ACTIONS.UPDATE,
      entity: AUDIT_ENTITIES.ASSET_CATEGORY,
      entityId: updated.assetcategorytypeid,
      details: { assetcategorytypename },
    });

    await invalidateCacheByPrefix("categories").catch(() => {});

    return NextResponse.json(updated, { status: 200 });
  } catch (e) {
    const denied = apiErrorResponse(e);
    if (denied) return denied;
    logger.error("PUT /api/assetCategory error", { error: e });

    if (e.code === "P2025") {
      return NextResponse.json(
        { error: "Asset category not found" },
        { status: 404 },
      );
    }

    return NextResponse.json(
      { error: "Failed to update asset category" },
      { status: 500 },
    );
  }
}

// DELETE /api/assetCategory
export async function DELETE(req: NextRequest) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;
    // Only admins can delete asset categories
    const admin = await requireApiAdmin();
    await requireWritableOrg(admin);

    const body = await req.json();
    const validated = validateBody(deleteAssetCategoryTypeSchema, body);
    if (validated instanceof NextResponse) return validated;
    const { assetcategorytypeid } = validated;

    const orgCtx = await getOrganizationContext();
    const orgId = orgCtx?.organization?.id;

    // Scope the lookup so foreign-org categories read as "not found".
    const category = await prisma.assetCategoryType.findFirst({
      where: { assetcategorytypeid, organizationId: orgId ?? null },
      select: { assetcategorytypename: true },
    });
    if (!category) {
      return NextResponse.json(
        { error: "Asset category not found" },
        { status: 404 },
      );
    }

    // Deliberately unscoped by organization: the FKs are NoAction, so a row
    // from any tenant would block the delete. Only existence is reported, never
    // a count, so nothing about other tenants leaks.
    const inUse = await prisma.asset.findFirst({
      where: { assetcategorytypeid },
      select: { assetcategorytypeid: true },
    });
    if (inUse) {
      return NextResponse.json(
        { error: "Category is still in use. Reassign its items first." },
        { status: 409 },
      );
    }

    const inTemplate = await prisma.assetTemplate.findFirst({
      where: { assetcategorytypeid },
      select: { id: true },
    });
    if (inTemplate) {
      return NextResponse.json(
        {
          error:
            "Category is still used by an asset template. Change or delete the template first.",
        },
        { status: 409 },
      );
    }

    await prisma.assetCategoryType.delete({ where: { assetcategorytypeid } });

    await createAuditLog({
      userId: admin.id,
      action: AUDIT_ACTIONS.DELETE,
      entity: AUDIT_ENTITIES.ASSET_CATEGORY,
      entityId: assetcategorytypeid,
      details: { assetcategorytypename: category.assetcategorytypename },
    });

    await invalidateCacheByPrefix("categories").catch(() => {});

    return NextResponse.json(
      { message: "Asset category deleted successfully" },
      { status: 200 },
    );
  } catch (e) {
    const denied = apiErrorResponse(e);
    if (denied) return denied;
    logger.error("DELETE /api/assetCategory error", { error: e });

    if (
      e instanceof Prisma.PrismaClientKnownRequestError &&
      e.code === "P2025"
    ) {
      return NextResponse.json(
        { error: "Asset category not found" },
        { status: 404 },
      );
    }

    return NextResponse.json(
      { error: "Failed to delete asset category" },
      { status: 500 },
    );
  }
}

export const dynamic = "force-dynamic";
