import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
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
import { conflictResponse } from "@/lib/concurrency";
import {
  findForeignReference,
  foreignReferenceError,
} from "@/lib/org-references";
import {
  createAuditLog,
  createAuditLogWithDiff,
  toRecord,
  AUDIT_ACTIONS,
  AUDIT_ENTITIES,
} from "@/lib/audit-log";
import { invalidateCacheByPrefix } from "@/lib/cache";
import {
  validateBody,
  createComponentSchema,
  updateComponentSchema,
  uuidSchema,
  idSchema,
} from "@/lib/validation";
import { triggerWebhook } from "@/lib/webhooks";
import { notifyIntegrations } from "@/lib/integrations/slack-teams";
import { componentStock } from "@/lib/component-stock";
import { isRequestRefusal } from "@/lib/request-items";
import { logger, logCatchError } from "@/lib/logger";
import {
  getOrganizationContext,
  scopeToOrganization,
} from "@/lib/organization-context";
import {
  parsePaginationParams,
  buildPrismaArgs,
  buildPaginatedResponse,
} from "@/lib/pagination";

const COMPONENT_SORT_FIELDS = ["name", "remainingQuantity", "createdAt"];

// Pagination: ?page=1&pageSize=25&sortBy=name&sortOrder=asc&search=keyword
export async function GET(req: Request) {
  try {
    await requirePermission("component:view");
    const orgCtx = await getOrganizationContext();
    const orgId = orgCtx?.organization?.id;

    const { searchParams } = new URL(req.url);

    // If no `page` param, return all results for backward compatibility
    if (!searchParams.has("page")) {
      const where = scopeToOrganization({}, orgId);
      const items = await prisma.component.findMany({
        where,
        orderBy: { name: "asc" },
        include: {
          category: true,
          manufacturer: true,
          supplier: true,
          location: true,
        },
      });
      return NextResponse.json(items, { status: 200 });
    }

    // Paginated path
    const params = parsePaginationParams(searchParams);
    const prismaArgs = buildPrismaArgs(params, COMPONENT_SORT_FIELDS, "id", {
      name: "asc",
    });

    const where: Record<string, unknown> = scopeToOrganization({}, orgId);

    let searchTruncated = false;
    // Full-text search using tsvector GIN index (falls back to ILIKE if needed)
    if (params.search) {
      const fullText = await searchIdsByFullText(
        "components",
        orgId,
        params.search,
      );
      const matchingIds = fullText?.ids ?? null;
      searchTruncated = fullText?.truncated ?? false;

      if (matchingIds && matchingIds.length > 0) {
        where.id = { in: matchingIds };
      } else {
        // Fallback to ILIKE when tsvector found nothing or the query failed (e.g. migration not applied yet)
        where.OR = [
          { name: { contains: params.search, mode: "insensitive" } },
          { serialNumber: { contains: params.search, mode: "insensitive" } },
        ];
      }
    }

    const [items, total] = await Promise.all([
      prisma.component.findMany({
        where,
        ...prismaArgs,
        include: {
          category: true,
          manufacturer: true,
          supplier: true,
          location: true,
        },
      }),
      prisma.component.count({ where }),
    ]);

    return NextResponse.json(
      buildPaginatedResponse(items, total, params, {
        truncated: searchTruncated,
      }),
      {
        status: 200,
      },
    );
  } catch (e: any) {
    const denied = apiErrorResponse(e);
    if (denied) return denied;
    logger.error("GET /api/components error", { error: e });

    return NextResponse.json(
      { error: "Failed to fetch components" },
      { status: 500 },
    );
  }
}

// POST /api/components
export async function POST(req: Request) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;
    const authUser = await requirePermission("component:create");
    await requireWritableOrg(authUser);

    const body = await req.json();
    const validated = validateBody(createComponentSchema, body);
    if (validated instanceof NextResponse) return validated;

    const {
      name,
      serialNumber,
      categoryId,
      totalQuantity,
      purchasePrice,
      purchaseDate,
      minQuantity,
      manufacturerId,
      supplierId,
      locationId,
    } = validated;

    const orgCtx = await getOrganizationContext();
    const orgId = orgCtx?.organization?.id;

    const foreign = await findForeignReference(orgId, {
      componentCategory: categoryId,
      manufacturer: manufacturerId,
      supplier: supplierId,
      location: locationId,
    });
    if (foreign) {
      return NextResponse.json(foreignReferenceError(foreign), {
        status: 400,
      });
    }

    const customFields = await customFieldsToSave(
      authUser,
      validated.customFields,
    );

    const created = await prisma.$transaction(async (tx) => {
      const component = await tx.component.create({
        data: {
          name,
          serialNumber: serialNumber ?? null,
          categoryId: categoryId ?? null,
          totalQuantity: totalQuantity ?? 0,
          remainingQuantity: totalQuantity ?? 0,
          purchasePrice: purchasePrice ?? null,
          purchaseDate: purchaseDate ? new Date(purchaseDate) : null,
          minQuantity: minQuantity ?? 0,
          manufacturerId: manufacturerId ?? null,
          supplierId: supplierId ?? null,
          locationId: locationId ?? null,
          organizationId: orgId ?? null,
        } as Prisma.ComponentUncheckedCreateInput,
      });
      await saveCustomFields(tx, {
        orgId,
        entityType: "component",
        entityId: component.id,
        values: customFields,
        requireAll: true,
      });
      return component;
    });

    await createAuditLog({
      userId: authUser.id,
      action: AUDIT_ACTIONS.CREATE,
      entity: AUDIT_ENTITIES.COMPONENT,
      entityId: created.id,
      details: { name },
    });

    // Webhook + integrations
    triggerWebhook(
      "component.created",
      {
        componentId: created.id,
        componentName: created.name,
      },
      created.organizationId,
    ).catch(() => {});
    notifyIntegrations("component.created", {
      componentName: created.name,
    }).catch(logCatchError("Integration notification failed"));

    // Bust the cached component list (per-org suffixed keys) so the new
    // component appears immediately instead of after the TTL.
    await invalidateCacheByPrefix("components_all");

    return NextResponse.json(created, { status: 201 });
  } catch (e: any) {
    const denied = apiErrorResponse(e);
    if (denied) return denied;
    logger.error("POST /api/components error", { error: e });

    return NextResponse.json(
      { error: "Failed to create component" },
      { status: 500 },
    );
  }
}

// PUT /api/components
export async function PUT(req: Request) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;
    const authUser = await requirePermission("component:edit");
    await requireWritableOrg(authUser);

    const validated = validateBody(
      updateComponentSchema.extend({ id: uuidSchema }),
      await req.json(),
    );
    if (validated instanceof NextResponse) return validated;
    const {
      id,
      _expectedVersion,
      customFields: sentFields,
      ...data
    } = validated;

    const orgCtx = await getOrganizationContext();
    const orgId = orgCtx?.organization?.id;

    // Verify component belongs to caller's org before updating
    const existing = await prisma.component.findFirst({
      where: scopeToOrganization({ id }, orgId),
    });
    if (!existing) {
      return NextResponse.json(
        { error: "Component not found" },
        { status: 404 },
      );
    }

    const conflict = conflictResponse(
      _expectedVersion || undefined,
      existing.updatedAt,
    );
    if (conflict) return conflict;

    const foreign = await findForeignReference(orgId, {
      componentCategory: data.categoryId,
      manufacturer: data.manufacturerId,
      supplier: data.supplierId,
      location: data.locationId,
    });
    if (foreign) {
      return NextResponse.json(foreignReferenceError(foreign), {
        status: 400,
      });
    }

    const updateData: Record<string, unknown> = {};

    if (data.name !== undefined) updateData.name = data.name;
    if (data.serialNumber !== undefined)
      updateData.serialNumber = data.serialNumber;
    if (data.categoryId !== undefined) updateData.categoryId = data.categoryId;
    if (data.totalQuantity !== undefined)
      updateData.totalQuantity = data.totalQuantity;
    if (data.purchasePrice !== undefined)
      updateData.purchasePrice = data.purchasePrice ?? null;
    if (data.purchaseDate !== undefined)
      updateData.purchaseDate = data.purchaseDate
        ? new Date(data.purchaseDate)
        : null;
    if (data.minQuantity !== undefined)
      updateData.minQuantity = data.minQuantity;
    if (data.manufacturerId !== undefined)
      updateData.manufacturerId = data.manufacturerId;
    if (data.supplierId !== undefined) updateData.supplierId = data.supplierId;
    if (data.locationId !== undefined) updateData.locationId = data.locationId;

    const customFields = await customFieldsToSave(authUser, sentFields);

    let customChanges: CustomFieldChange[] = [];
    const updated = await prisma.$transaction(async (tx) => {
      const stock = await componentStock(tx, existing.id, orgId ?? null, {
        totalQuantity: data.totalQuantity,
        remainingQuantity: data.remainingQuantity,
      });
      const saved = await tx.component.update({
        where: scopeToOrganization({ id: existing.id }, orgId),
        data: { ...updateData, ...stock },
      });
      customChanges = await saveCustomFields(tx, {
        orgId,
        entityType: "component",
        entityId: existing.id,
        values: customFields,
        requireAll: true,
      });
      return saved;
    });

    await createAuditLogWithDiff({
      userId: authUser.id,
      action: AUDIT_ACTIONS.UPDATE,
      entity: AUDIT_ENTITIES.COMPONENT,
      entityId: updated.id,
      before: toRecord(existing),
      after: toRecord(updated),
      customFields: customChanges,
      details: { name: updated.name },
    });

    // Webhook + integrations
    triggerWebhook(
      "component.updated",
      {
        componentId: updated.id,
        componentName: updated.name,
        changes: Object.keys(data),
      },
      updated.organizationId,
    ).catch(() => {});
    notifyIntegrations("component.updated", {
      componentName: updated.name,
    }).catch(logCatchError("Integration notification failed"));

    await invalidateCacheByPrefix("components_all");

    return NextResponse.json(updated, { status: 200 });
  } catch (e: any) {
    const denied = apiErrorResponse(e);
    if (denied) return denied;
    if (isRequestRefusal(e)) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    logger.error("PUT /api/components error", { error: e });

    if (e.code === "P2025") {
      return NextResponse.json(
        { error: "Component not found" },
        { status: 404 },
      );
    }

    return NextResponse.json(
      { error: "Failed to update component" },
      { status: 500 },
    );
  }
}

export async function DELETE(req: Request) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;
    const authUser = await requirePermission("component:delete");
    await requireWritableOrg(authUser);

    const data = validateBody(idSchema, await req.json());
    if (data instanceof NextResponse) return data;
    const { id } = data;

    const orgCtx = await getOrganizationContext();
    const orgId = orgCtx?.organization?.id;

    // Get component details before deletion, scoped to caller's org
    const component = await prisma.component.findFirst({
      where: scopeToOrganization({ id }, orgId),
      select: { id: true, name: true },
    });

    if (!component) {
      return NextResponse.json(
        { error: "Component not found" },
        { status: 404 },
      );
    }

    await prisma.$transaction([
      prisma.component.delete({
        where: scopeToOrganization({ id: component.id }, orgId),
      }),
      prisma.custom_field_values.deleteMany({
        where: { entityId: component.id },
      }),
    ]);

    await createAuditLog({
      userId: authUser.id,
      action: AUDIT_ACTIONS.DELETE,
      entity: AUDIT_ENTITIES.COMPONENT,
      entityId: id,
      details: { name: component.name },
    });

    // Webhook + integrations
    triggerWebhook(
      "component.deleted",
      {
        componentId: id,
        componentName: component.name,
      },
      orgId,
    ).catch(() => {});
    notifyIntegrations("component.deleted", {
      componentName: component.name,
    }).catch(logCatchError("Integration notification failed"));

    await invalidateCacheByPrefix("components_all");

    return NextResponse.json(
      { message: "Component deleted successfully" },
      { status: 200 },
    );
  } catch (e: any) {
    const denied = apiErrorResponse(e);
    if (denied) return denied;
    logger.error("DELETE /api/components error", { error: e });

    if (e.code === "P2025") {
      return NextResponse.json(
        { error: "Component not found" },
        { status: 404 },
      );
    }

    return NextResponse.json(
      { error: "Failed to delete component" },
      { status: 500 },
    );
  }
}

export const dynamic = "force-dynamic";
