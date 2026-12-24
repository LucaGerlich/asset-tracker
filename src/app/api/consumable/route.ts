import { type NextRequest, NextResponse } from "next/server";
import prisma from "../../../lib/prisma";
import { searchIdsByFullText } from "@/lib/fulltext-search";
import { Prisma } from "@prisma/client";
import {
  requirePermission,
  requireNotDemoMode,
  requireWritableOrg,
} from "@/lib/api-auth";
import { apiErrorResponse } from "@/lib/errors";
import { customFieldsToSave, saveCustomFields } from "@/lib/custom-fields";
import type { CustomFieldChange } from "@/lib/audit-change";
import {
  findForeignReference,
  foreignReferenceError,
} from "@/lib/org-references";
import { invalidateCacheByPrefix } from "@/lib/cache";
import {
  createConsumableSchema,
  consumableUpdateRequestSchema,
  consumableRestockSchema,
  uuidSchema,
  validateBody,
} from "@/lib/validation";
import {
  createAuditLog,
  createAuditLogWithDiff,
  toRecord,
  AUDIT_ACTIONS,
  AUDIT_ENTITIES,
} from "@/lib/audit-log";
import {
  getOrganizationContext,
  scopeToOrganization,
} from "@/lib/organization-context";
import {
  parsePaginationParams,
  buildPrismaArgs,
  buildPaginatedResponse,
} from "@/lib/pagination";
import { logger } from "@/lib/logger";
import { conflictResponse } from "@/lib/concurrency";

const CONSUMABLE_SORT_FIELDS = ["consumablename", "quantity", "creation_date"];

// Pagination: ?page=1&pageSize=25&sortBy=consumablename&sortOrder=asc&search=keyword
export async function GET(req: NextRequest) {
  try {
    // Require consumable:view permission to view consumables
    await requirePermission("consumable:view");
    const orgCtx = await getOrganizationContext();
    const orgId = orgCtx?.organization?.id;

    const searchParams = req.nextUrl.searchParams;

    // If no `page` param, return all results for backward compatibility
    if (!searchParams.has("page")) {
      const where = scopeToOrganization({}, orgId);
      const items = await prisma.consumable.findMany({
        where,
        orderBy: { consumablename: "asc" },
      });
      return NextResponse.json(items, { status: 200 });
    }

    // Paginated path
    const params = parsePaginationParams(searchParams);
    const prismaArgs = buildPrismaArgs(
      params,
      CONSUMABLE_SORT_FIELDS,
      "consumableid",
      { consumablename: "asc" },
    );

    const where: Record<string, unknown> = scopeToOrganization({}, orgId);

    let searchTruncated = false;
    // Full-text search using tsvector GIN index (falls back to ILIKE if needed)
    if (params.search) {
      const fullText = await searchIdsByFullText(
        "consumable",
        orgId,
        params.search,
      );
      const matchingIds = fullText?.ids ?? null;
      searchTruncated = fullText?.truncated ?? false;

      if (matchingIds && matchingIds.length > 0) {
        where.consumableid = { in: matchingIds };
      } else {
        // Fallback to ILIKE when tsvector found nothing or the query failed (e.g. migration not applied yet)
        where.consumablename = { contains: params.search, mode: "insensitive" };
      }
    }

    const [items, total] = await Promise.all([
      prisma.consumable.findMany({ where, ...prismaArgs }),
      prisma.consumable.count({ where }),
    ]);

    return NextResponse.json(
      buildPaginatedResponse(items, total, params, {
        truncated: searchTruncated,
      }),
      {
        status: 200,
      },
    );
  } catch (e) {
    const denied = apiErrorResponse(e);
    if (denied) return denied;
    logger.error("GET /api/consumable error", { error: e });

    return NextResponse.json(
      { error: "Failed to fetch consumables" },
      { status: 500 },
    );
  }
}

// POST /api/consumable
export async function POST(req: NextRequest) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;
    // Require consumable:create permission to create consumables
    const admin = await requirePermission("consumable:create");
    await requireWritableOrg(admin);
    const orgCtx = await getOrganizationContext();
    const orgId = orgCtx?.organization?.id;

    const body = await req.json();

    const validationResult = createConsumableSchema.safeParse(body);
    if (!validationResult.success) {
      return NextResponse.json(
        {
          error: "Validation failed",
          details: validationResult.error.issues,
        },
        { status: 400 },
      );
    }

    const {
      consumablename,
      consumablecategorytypeid,
      manufacturerid,
      supplierid,
      purchaseprice,
      purchasedate,
      minQuantity,
      quantity,
    } = validationResult.data;

    const foreign = await findForeignReference(orgId, {
      consumableCategory: consumablecategorytypeid,
      manufacturer: manufacturerid,
      supplier: supplierid,
    });
    if (foreign) {
      return NextResponse.json(foreignReferenceError(foreign), {
        status: 400,
      });
    }

    const customFields = await customFieldsToSave(
      admin,
      validationResult.data.customFields,
    );

    const created = await prisma.$transaction(async (tx) => {
      const consumable = await tx.consumable.create({
        data: {
          consumablename,
          consumablecategorytypeid,
          manufacturerid,
          supplierid,
          purchaseprice: purchaseprice ?? null,
          purchasedate: purchasedate ? new Date(purchasedate) : null,
          minQuantity: minQuantity ?? 0,
          quantity: quantity ?? 0,
          organizationId: orgId || null,
          creation_date: new Date(),
        } as Prisma.consumableUncheckedCreateInput,
      });
      await saveCustomFields(tx, {
        orgId,
        entityType: "consumable",
        entityId: consumable.consumableid,
        values: customFields,
        requireAll: true,
      });
      return consumable;
    });

    await createAuditLog({
      userId: admin.id,
      action: AUDIT_ACTIONS.CREATE,
      entity: AUDIT_ENTITIES.CONSUMABLE,
      entityId: created.consumableid,
      details: { consumablename },
    });

    invalidateCacheByPrefix("consumables_all").catch(() => {});
    return NextResponse.json(created, { status: 201 });
  } catch (e) {
    const denied = apiErrorResponse(e);
    if (denied) return denied;
    logger.error("POST /api/consumable error", { error: e });

    return NextResponse.json(
      { error: "Failed to create consumable" },
      { status: 500 },
    );
  }
}

// PUT /api/consumable
export async function PUT(req: NextRequest) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;
    // Require consumable:edit permission to update consumables
    const admin = await requirePermission("consumable:edit");
    await requireWritableOrg(admin);

    const body = (await req.json()) ?? {};
    if (body.quantity === null || body.minQuantity === null) {
      return NextResponse.json(
        { error: "Quantity and minimum quantity cannot be empty" },
        { status: 400 },
      );
    }
    const data = validateBody(consumableUpdateRequestSchema, body);
    if (data instanceof NextResponse) return data;
    const {
      consumableid,
      consumablename,
      consumablecategorytypeid,
      manufacturerid,
      supplierid,
      purchaseprice,
      purchasedate,
      minQuantity,
      quantity,
      _expectedVersion,
    } = data;

    const orgCtx = await getOrganizationContext();
    const orgId = orgCtx?.organization?.id;
    const existingConsumable = await prisma.consumable.findFirst({
      where: scopeToOrganization({ consumableid }, orgId),
    });
    if (!existingConsumable) {
      return NextResponse.json(
        { error: "Consumable not found" },
        { status: 404 },
      );
    }

    // Optimistic concurrency check
    const conflict = conflictResponse(
      _expectedVersion ?? undefined,
      existingConsumable.change_date,
    );
    if (conflict) return conflict;

    const foreign = await findForeignReference(orgId, {
      consumableCategory: consumablecategorytypeid,
      manufacturer: manufacturerid,
      supplier: supplierid,
    });
    if (foreign) {
      return NextResponse.json(foreignReferenceError(foreign), {
        status: 400,
      });
    }

    const customFields = await customFieldsToSave(admin, data.customFields);

    let customChanges: CustomFieldChange[] = [];
    const updated = await prisma.$transaction(async (tx) => {
      const saved = await tx.consumable.update({
        where: scopeToOrganization(
          { consumableid: existingConsumable.consumableid },
          orgId,
        ),
        data: {
          ...(consumablename !== undefined && { consumablename }),
          ...(consumablecategorytypeid !== undefined && {
            consumablecategorytypeid,
          }),
          ...(manufacturerid !== undefined && { manufacturerid }),
          ...(supplierid !== undefined && { supplierid }),
          ...(purchaseprice !== undefined && {
            purchaseprice: purchaseprice ?? null,
          }),
          ...(purchasedate !== undefined && {
            purchasedate: purchasedate ? new Date(purchasedate) : null,
          }),
          ...(minQuantity !== undefined && { minQuantity }),
          ...(quantity !== undefined && { quantity }),
          change_date: new Date(),
        },
      });
      customChanges = await saveCustomFields(tx, {
        orgId,
        entityType: "consumable",
        entityId: existingConsumable.consumableid,
        values: customFields,
        requireAll: true,
      });
      return saved;
    });

    await createAuditLogWithDiff({
      userId: admin.id,
      action: AUDIT_ACTIONS.UPDATE,
      entity: AUDIT_ENTITIES.CONSUMABLE,
      entityId: updated.consumableid,
      before: toRecord(existingConsumable),
      after: toRecord(updated),
      customFields: customChanges,
      details: { consumablename: updated.consumablename },
    });

    invalidateCacheByPrefix("consumables_all").catch(() => {});
    return NextResponse.json(updated, { status: 200 });
  } catch (e) {
    const denied = apiErrorResponse(e);
    if (denied) return denied;
    logger.error("PUT /api/consumable error", { error: e });

    if (e.code === "P2025") {
      return NextResponse.json(
        { error: "Consumable not found" },
        { status: 404 },
      );
    }

    return NextResponse.json(
      { error: "Failed to update consumable" },
      { status: 500 },
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;
    // Require consumable:delete permission to delete consumables
    const admin = await requirePermission("consumable:delete");
    await requireWritableOrg(admin);

    const body = (await req.json()) ?? {};
    const { consumableid } = body;

    const idValidation = uuidSchema.safeParse(consumableid);
    if (!idValidation.success) {
      return NextResponse.json(
        { error: "Invalid consumable ID" },
        { status: 400 },
      );
    }

    const orgCtx = await getOrganizationContext();
    const orgId = orgCtx?.organization?.id;

    // Verify consumable belongs to user's organization
    const consumable = await prisma.consumable.findFirst({
      where: scopeToOrganization({ consumableid }, orgId),
      select: { consumablename: true, consumableid: true },
    });

    if (!consumable) {
      return NextResponse.json(
        { error: "Consumable not found" },
        { status: 404 },
      );
    }

    // The item first: a request filed at the same moment waits for its lock.
    await prisma.$transaction([
      prisma.consumable.delete({ where: { consumableid } }),
      prisma.custom_field_values.deleteMany({
        where: { entityId: consumableid },
      }),
      prisma.itemRequest.deleteMany({
        where: { entityType: "consumable", entityId: consumableid },
      }),
    ]);

    await createAuditLog({
      userId: admin.id,
      action: AUDIT_ACTIONS.DELETE,
      entity: AUDIT_ENTITIES.CONSUMABLE,
      entityId: consumableid,
      details: { consumablename: consumable.consumablename },
    });

    await invalidateCacheByPrefix("consumables_all").catch(() => {});

    return NextResponse.json(
      { message: "Consumable deleted successfully" },
      { status: 200 },
    );
  } catch (e) {
    const denied = apiErrorResponse(e);
    if (denied) return denied;
    logger.error("DELETE /api/consumable error", { error: e });

    if (e.code === "P2025") {
      return NextResponse.json(
        { error: "Consumable not found" },
        { status: 404 },
      );
    }

    return NextResponse.json(
      { error: "Failed to delete consumable" },
      { status: 500 },
    );
  }
}

// PATCH /api/consumable (restock)
export async function PATCH(req: NextRequest) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;
    const admin = await requirePermission("consumable:edit");
    await requireWritableOrg(admin);
    const data = validateBody(consumableRestockSchema, await req.json());
    if (data instanceof NextResponse) return data;
    const { consumableid, addQuantity } = data;

    const orgCtx = await getOrganizationContext();
    const orgId = orgCtx?.organization?.id;
    const existingConsumable = await prisma.consumable.findFirst({
      where: scopeToOrganization({ consumableid }, orgId),
    });
    if (!existingConsumable) {
      return NextResponse.json(
        { error: "Consumable not found" },
        { status: 404 },
      );
    }

    const updated = await prisma.consumable.update({
      where: scopeToOrganization(
        { consumableid: existingConsumable.consumableid },
        orgId,
      ),
      data: { quantity: { increment: addQuantity }, change_date: new Date() },
    });

    await createAuditLog({
      userId: admin.id,
      action: AUDIT_ACTIONS.UPDATE,
      entity: AUDIT_ENTITIES.CONSUMABLE,
      entityId: updated.consumableid,
      details: {
        consumablename: updated.consumablename,
        restockQuantity: addQuantity,
      },
    });

    await invalidateCacheByPrefix("consumables_all").catch(() => {});

    return NextResponse.json(updated, { status: 200 });
  } catch (e) {
    const denied = apiErrorResponse(e);
    if (denied) return denied;
    logger.error("PATCH /api/consumable error", { error: e });

    if (e.code === "P2025") {
      return NextResponse.json(
        { error: "Consumable not found" },
        { status: 404 },
      );
    }

    return NextResponse.json(
      { error: "Failed to restock consumable" },
      { status: 500 },
    );
  }
}

export const dynamic = "force-dynamic";
