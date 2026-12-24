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
  createAccessoryCategoryTypeSchema,
  updateAccessoryCategoryTypeSchema,
  deleteAccessoryCategoryTypeSchema,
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

const ACCESSORY_CATEGORY_SORT_FIELDS = ["accessoriecategorytypename"];

export async function GET(req: NextRequest) {
  try {
    // Require authentication to view accessory categories
    await requireApiAuth();
    const orgCtx = await getOrganizationContext();
    const orgId = orgCtx?.organization?.id;

    const searchParams = req.nextUrl.searchParams;

    // If no `page` param, return all results for backward compatibility
    if (!searchParams.has("page")) {
      const items = await prisma.accessorieCategoryType.findMany({
        where: { organizationId: orgId ?? null },
        orderBy: { accessoriecategorytypename: "asc" },
      });
      return NextResponse.json(items, { status: 200 });
    }

    // Paginated path
    const params = parsePaginationParams(searchParams);
    const prismaArgs = buildPrismaArgs(
      params,
      ACCESSORY_CATEGORY_SORT_FIELDS,
      "accessoriecategorytypeid",
      { accessoriecategorytypename: "asc" },
    );

    const where: Record<string, unknown> = { organizationId: orgId ?? null };

    // Search filter
    if (params.search) {
      where.OR = [
        {
          accessoriecategorytypename: {
            contains: params.search,
            mode: "insensitive",
          },
        },
      ];
    }

    const [items, total] = await Promise.all([
      prisma.accessorieCategoryType.findMany({ where, ...prismaArgs }),
      prisma.accessorieCategoryType.count({ where }),
    ]);

    return NextResponse.json(buildPaginatedResponse(items, total, params), {
      status: 200,
    });
  } catch (e) {
    const denied = apiErrorResponse(e);
    if (denied) return denied;
    logger.error("GET /api/accessoryCategory error", { error: e });

    return NextResponse.json(
      { error: "Failed to fetch accessory categories" },
      { status: 500 },
    );
  }
}

// POST /api/accessoryCategory
export async function POST(req: NextRequest) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;
    // Only admins can create accessory categories
    const admin = await requireApiAdmin();
    await requireWritableOrg(admin);

    const body = await req.json();

    const validationResult = createAccessoryCategoryTypeSchema.safeParse(body);
    if (!validationResult.success) {
      return NextResponse.json(
        {
          error: "Validation failed",
          details: validationResult.error.issues,
        },
        { status: 400 },
      );
    }

    const { accessoriecategorytypename } = validationResult.data;

    const orgCtx = await getOrganizationContext();
    const orgId = orgCtx?.organization?.id;

    const created = await prisma.accessorieCategoryType.create({
      data: {
        accessoriecategorytypename,
        organizationId: orgId ?? null,
      } as Prisma.accessorieCategoryTypeUncheckedCreateInput,
    });

    await createAuditLog({
      userId: admin.id,
      action: AUDIT_ACTIONS.CREATE,
      entity: AUDIT_ENTITIES.ACCESSORY_CATEGORY,
      entityId: created.accessoriecategorytypeid,
      details: { accessoriecategorytypename },
    });

    await invalidateCacheByPrefix("accessory_categories").catch(() => {});

    return NextResponse.json(created, { status: 201 });
  } catch (e) {
    const denied = apiErrorResponse(e);
    if (denied) return denied;
    logger.error("POST /api/accessoryCategory error", { error: e });

    return NextResponse.json(
      { error: "Failed to create accessory category" },
      { status: 500 },
    );
  }
}

// PUT /api/accessoryCategory
export async function PUT(req: NextRequest) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;
    // Only admins can update accessory categories
    const admin = await requireApiAdmin();
    await requireWritableOrg(admin);

    const body = (await req.json()) ?? {};

    const idValidation = uuidSchema.safeParse(body.accessoriecategorytypeid);
    if (!idValidation.success) {
      return NextResponse.json(
        { error: "Invalid accessory category ID" },
        { status: 400 },
      );
    }

    const dataValidation = updateAccessoryCategoryTypeSchema.safeParse(body);
    if (!dataValidation.success) {
      return NextResponse.json(
        {
          error: "Validation failed",
          details: dataValidation.error.issues,
        },
        { status: 400 },
      );
    }

    const { accessoriecategorytypeid, accessoriecategorytypename } = body;

    const orgCtx = await getOrganizationContext();
    const orgId = orgCtx?.organization?.id;

    // Verify ownership
    const existing = await prisma.accessorieCategoryType.findFirst({
      where: { accessoriecategorytypeid, organizationId: orgId ?? null },
    });
    if (!existing) {
      return NextResponse.json(
        { error: "Accessory category not found" },
        { status: 404 },
      );
    }

    const updated = await prisma.accessorieCategoryType.update({
      where: { accessoriecategorytypeid },
      data: {
        accessoriecategorytypename,
      },
    });

    await createAuditLog({
      userId: admin.id,
      action: AUDIT_ACTIONS.UPDATE,
      entity: AUDIT_ENTITIES.ACCESSORY_CATEGORY,
      entityId: updated.accessoriecategorytypeid,
      details: { accessoriecategorytypename },
    });

    await invalidateCacheByPrefix("accessory_categories").catch(() => {});

    return NextResponse.json(updated, { status: 200 });
  } catch (e) {
    const denied = apiErrorResponse(e);
    if (denied) return denied;
    logger.error("PUT /api/accessoryCategory error", { error: e });

    if (e.code === "P2025") {
      return NextResponse.json(
        { error: "Accessory category not found" },
        { status: 404 },
      );
    }

    return NextResponse.json(
      { error: "Failed to update accessory category" },
      { status: 500 },
    );
  }
}

// DELETE /api/accessoryCategory
export async function DELETE(req: NextRequest) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;
    // Only admins can delete accessory categories
    const admin = await requireApiAdmin();
    await requireWritableOrg(admin);

    const body = await req.json();
    const validated = validateBody(deleteAccessoryCategoryTypeSchema, body);
    if (validated instanceof NextResponse) return validated;
    const { accessoriecategorytypeid } = validated;

    const orgCtx = await getOrganizationContext();
    const orgId = orgCtx?.organization?.id;

    // Scope the lookup so foreign-org categories read as "not found".
    const category = await prisma.accessorieCategoryType.findFirst({
      where: { accessoriecategorytypeid, organizationId: orgId ?? null },
      select: { accessoriecategorytypename: true },
    });
    if (!category) {
      return NextResponse.json(
        { error: "Accessory category not found" },
        { status: 404 },
      );
    }

    // Deliberately unscoped by organization: the FKs are NoAction, so a row
    // from any tenant would block the delete. Only existence is reported, never
    // a count, so nothing about other tenants leaks.
    const inUse = await prisma.accessories.findFirst({
      where: { accessoriecategorytypeid },
      select: { accessoriecategorytypeid: true },
    });
    if (inUse) {
      return NextResponse.json(
        { error: "Category is still in use. Reassign its items first." },
        { status: 409 },
      );
    }

    await prisma.accessorieCategoryType.delete({
      where: { accessoriecategorytypeid },
    });

    await createAuditLog({
      userId: admin.id,
      action: AUDIT_ACTIONS.DELETE,
      entity: AUDIT_ENTITIES.ACCESSORY_CATEGORY,
      entityId: accessoriecategorytypeid,
      details: {
        accessoriecategorytypename: category.accessoriecategorytypename,
      },
    });

    await invalidateCacheByPrefix("accessory_categories").catch(() => {});

    return NextResponse.json(
      { message: "Accessory category deleted successfully" },
      { status: 200 },
    );
  } catch (e) {
    const denied = apiErrorResponse(e);
    if (denied) return denied;
    logger.error("DELETE /api/accessoryCategory error", { error: e });

    if (
      e instanceof Prisma.PrismaClientKnownRequestError &&
      e.code === "P2025"
    ) {
      return NextResponse.json(
        { error: "Accessory category not found" },
        { status: 404 },
      );
    }

    return NextResponse.json(
      { error: "Failed to delete accessory category" },
      { status: 500 },
    );
  }
}

export const dynamic = "force-dynamic";
