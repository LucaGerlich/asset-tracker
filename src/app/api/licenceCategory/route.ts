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
  createLicenceCategoryTypeSchema,
  updateLicenceCategoryTypeSchema,
  deleteLicenceCategoryTypeSchema,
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

const LICENCE_CATEGORY_SORT_FIELDS = ["licencecategorytypename"];

export async function GET(req: NextRequest) {
  try {
    // Require authentication to view licence categories
    await requireApiAuth();
    const orgCtx = await getOrganizationContext();
    const orgId = orgCtx?.organization?.id;

    const searchParams = req.nextUrl.searchParams;

    // If no `page` param, return all results for backward compatibility
    if (!searchParams.has("page")) {
      const items = await prisma.licenceCategoryType.findMany({
        where: { organizationId: orgId ?? null },
        orderBy: { licencecategorytypename: "asc" },
      });
      return NextResponse.json(items, { status: 200 });
    }

    // Paginated path
    const params = parsePaginationParams(searchParams);
    const prismaArgs = buildPrismaArgs(
      params,
      LICENCE_CATEGORY_SORT_FIELDS,
      "licencecategorytypeid",
      { licencecategorytypename: "asc" },
    );

    const where: Record<string, unknown> = { organizationId: orgId ?? null };

    // Search filter
    if (params.search) {
      where.OR = [
        {
          licencecategorytypename: {
            contains: params.search,
            mode: "insensitive",
          },
        },
      ];
    }

    const [items, total] = await Promise.all([
      prisma.licenceCategoryType.findMany({ where, ...prismaArgs }),
      prisma.licenceCategoryType.count({ where }),
    ]);

    return NextResponse.json(buildPaginatedResponse(items, total, params), {
      status: 200,
    });
  } catch (e) {
    const denied = apiErrorResponse(e);
    if (denied) return denied;
    logger.error("GET /api/licenceCategory error", { error: e });

    return NextResponse.json(
      { error: "Failed to fetch licence categories" },
      { status: 500 },
    );
  }
}

// POST /api/licenceCategory
export async function POST(req: NextRequest) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;
    // Only admins can create licence categories
    const admin = await requireApiAdmin();
    await requireWritableOrg(admin);

    const body = await req.json();

    const validationResult = createLicenceCategoryTypeSchema.safeParse(body);
    if (!validationResult.success) {
      return NextResponse.json(
        {
          error: "Validation failed",
          details: validationResult.error.issues,
        },
        { status: 400 },
      );
    }

    const { licencecategorytypename } = validationResult.data;

    const orgCtx = await getOrganizationContext();
    const orgId = orgCtx?.organization?.id;

    const created = await prisma.licenceCategoryType.create({
      data: {
        licencecategorytypename,
        organizationId: orgId ?? null,
      } as Prisma.licenceCategoryTypeUncheckedCreateInput,
    });

    await createAuditLog({
      userId: admin.id,
      action: AUDIT_ACTIONS.CREATE,
      entity: AUDIT_ENTITIES.LICENCE_CATEGORY,
      entityId: created.licencecategorytypeid,
      details: { licencecategorytypename },
    });

    await invalidateCacheByPrefix("licence_categories").catch(() => {});

    return NextResponse.json(created, { status: 201 });
  } catch (e) {
    const denied = apiErrorResponse(e);
    if (denied) return denied;
    logger.error("POST /api/licenceCategory error", { error: e });

    return NextResponse.json(
      { error: "Failed to create licence category" },
      { status: 500 },
    );
  }
}

// PUT /api/licenceCategory
export async function PUT(req: NextRequest) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;
    // Only admins can update licence categories
    const admin = await requireApiAdmin();
    await requireWritableOrg(admin);

    const body = (await req.json()) ?? {};

    const idValidation = uuidSchema.safeParse(body.licencecategorytypeid);
    if (!idValidation.success) {
      return NextResponse.json(
        { error: "Invalid licence category ID" },
        { status: 400 },
      );
    }

    const dataValidation = updateLicenceCategoryTypeSchema.safeParse(body);
    if (!dataValidation.success) {
      return NextResponse.json(
        {
          error: "Validation failed",
          details: dataValidation.error.issues,
        },
        { status: 400 },
      );
    }

    const { licencecategorytypeid, licencecategorytypename } = body;

    const orgCtx = await getOrganizationContext();
    const orgId = orgCtx?.organization?.id;

    // Verify ownership
    const existing = await prisma.licenceCategoryType.findFirst({
      where: { licencecategorytypeid, organizationId: orgId ?? null },
    });
    if (!existing) {
      return NextResponse.json(
        { error: "Licence category not found" },
        { status: 404 },
      );
    }

    const updated = await prisma.licenceCategoryType.update({
      where: { licencecategorytypeid },
      data: {
        licencecategorytypename,
      },
    });

    await createAuditLog({
      userId: admin.id,
      action: AUDIT_ACTIONS.UPDATE,
      entity: AUDIT_ENTITIES.LICENCE_CATEGORY,
      entityId: updated.licencecategorytypeid,
      details: { licencecategorytypename },
    });

    await invalidateCacheByPrefix("licence_categories").catch(() => {});

    return NextResponse.json(updated, { status: 200 });
  } catch (e) {
    const denied = apiErrorResponse(e);
    if (denied) return denied;
    logger.error("PUT /api/licenceCategory error", { error: e });

    if (e.code === "P2025") {
      return NextResponse.json(
        { error: "Licence category not found" },
        { status: 404 },
      );
    }

    return NextResponse.json(
      { error: "Failed to update licence category" },
      { status: 500 },
    );
  }
}

// DELETE /api/licenceCategory
export async function DELETE(req: NextRequest) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;
    // Only admins can delete licence categories
    const admin = await requireApiAdmin();
    await requireWritableOrg(admin);

    const body = await req.json();
    const validated = validateBody(deleteLicenceCategoryTypeSchema, body);
    if (validated instanceof NextResponse) return validated;
    const { licencecategorytypeid } = validated;

    const orgCtx = await getOrganizationContext();
    const orgId = orgCtx?.organization?.id;

    // Scope the lookup so foreign-org categories read as "not found".
    const category = await prisma.licenceCategoryType.findFirst({
      where: { licencecategorytypeid, organizationId: orgId ?? null },
      select: { licencecategorytypename: true },
    });
    if (!category) {
      return NextResponse.json(
        { error: "Licence category not found" },
        { status: 404 },
      );
    }

    // Deliberately unscoped by organization: the FKs are NoAction, so a row
    // from any tenant would block the delete. Only existence is reported, never
    // a count, so nothing about other tenants leaks.
    const inUse = await prisma.licence.findFirst({
      where: { licencecategorytypeid },
      select: { licencecategorytypeid: true },
    });
    if (inUse) {
      return NextResponse.json(
        { error: "Category is still in use. Reassign its items first." },
        { status: 409 },
      );
    }

    await prisma.licenceCategoryType.delete({
      where: { licencecategorytypeid },
    });

    await createAuditLog({
      userId: admin.id,
      action: AUDIT_ACTIONS.DELETE,
      entity: AUDIT_ENTITIES.LICENCE_CATEGORY,
      entityId: licencecategorytypeid,
      details: { licencecategorytypename: category.licencecategorytypename },
    });

    await invalidateCacheByPrefix("licence_categories").catch(() => {});

    return NextResponse.json(
      { message: "Licence category deleted successfully" },
      { status: 200 },
    );
  } catch (e) {
    const denied = apiErrorResponse(e);
    if (denied) return denied;
    logger.error("DELETE /api/licenceCategory error", { error: e });

    if (
      e instanceof Prisma.PrismaClientKnownRequestError &&
      e.code === "P2025"
    ) {
      return NextResponse.json(
        { error: "Licence category not found" },
        { status: 404 },
      );
    }

    return NextResponse.json(
      { error: "Failed to delete licence category" },
      { status: 500 },
    );
  }
}

export const dynamic = "force-dynamic";
