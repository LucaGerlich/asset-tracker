import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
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
import { validateBody, updateComponentSchema } from "@/lib/validation";
import { logger } from "@/lib/logger";
import { componentStock } from "@/lib/component-stock";
import { isRequestRefusal } from "@/lib/request-items";
import {
  getOrganizationContext,
  scopeToOrganization,
} from "@/lib/organization-context";

interface RouteParams {
  params: Promise<{ id: string }>;
}

// GET /api/components/[id]
export async function GET(req: NextRequest, { params }: RouteParams) {
  try {
    await requirePermission("component:view");

    const { id } = await params;
    const orgCtx = await getOrganizationContext();
    const orgId = orgCtx?.organization?.id;

    const component = await prisma.component.findFirst({
      where: scopeToOrganization({ id }, orgId),
      include: {
        category: true,
        manufacturer: true,
        supplier: true,
        location: true,
        checkouts: {
          include: {
            asset: true,
            checkedOutByUser: {
              select: { userid: true, firstname: true, lastname: true },
            },
          },
          orderBy: { checkedOutAt: "desc" },
        },
      },
    });

    if (!component) {
      return NextResponse.json(
        { error: "Component not found" },
        { status: 404 },
      );
    }

    return NextResponse.json(component, { status: 200 });
  } catch (e: any) {
    const denied = apiErrorResponse(e);
    if (denied) return denied;
    logger.error("GET /api/components/[id] error", { error: e });

    return NextResponse.json(
      { error: "Failed to fetch component" },
      { status: 500 },
    );
  }
}

// PUT /api/components/[id]
export async function PUT(req: NextRequest, { params }: RouteParams) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;
    const authUser = await requirePermission("component:edit");
    await requireWritableOrg(authUser);

    const { id } = await params;
    const orgCtx = await getOrganizationContext();
    const orgId = orgCtx?.organization?.id;

    // Verify component belongs to user's organization
    const existingComponent = await prisma.component.findFirst({
      where: scopeToOrganization({ id }, orgId),
    });
    if (!existingComponent) {
      return NextResponse.json(
        { error: "Component not found" },
        { status: 404 },
      );
    }

    const body = await req.json();
    const validated = validateBody(updateComponentSchema, body);
    if (validated instanceof NextResponse) return validated;

    const conflict = conflictResponse(
      validated._expectedVersion || undefined,
      existingComponent.updatedAt,
    );
    if (conflict) return conflict;

    const foreign = await findForeignReference(orgId, {
      componentCategory: validated.categoryId,
      manufacturer: validated.manufacturerId,
      supplier: validated.supplierId,
      location: validated.locationId,
    });
    if (foreign) {
      return NextResponse.json(foreignReferenceError(foreign), {
        status: 400,
      });
    }

    const updateData: Record<string, unknown> = {};

    if (validated.name !== undefined) updateData.name = validated.name;
    if (validated.serialNumber !== undefined)
      updateData.serialNumber = validated.serialNumber;
    if (validated.categoryId !== undefined)
      updateData.categoryId = validated.categoryId;
    if (validated.totalQuantity !== undefined)
      updateData.totalQuantity = validated.totalQuantity;
    if (validated.purchasePrice !== undefined)
      updateData.purchasePrice = validated.purchasePrice ?? null;
    if (validated.purchaseDate !== undefined)
      updateData.purchaseDate = validated.purchaseDate
        ? new Date(validated.purchaseDate)
        : null;
    if (validated.minQuantity !== undefined)
      updateData.minQuantity = validated.minQuantity;
    if (validated.manufacturerId !== undefined)
      updateData.manufacturerId = validated.manufacturerId;
    if (validated.supplierId !== undefined)
      updateData.supplierId = validated.supplierId;
    if (validated.locationId !== undefined)
      updateData.locationId = validated.locationId;

    const customFields = await customFieldsToSave(
      authUser,
      validated.customFields,
    );

    let customChanges: CustomFieldChange[] = [];
    const updated = await prisma.$transaction(async (tx) => {
      const stock = await componentStock(tx, id, orgId ?? null, {
        totalQuantity: validated.totalQuantity,
      });
      const saved = await tx.component.update({
        where: { id },
        data: { ...updateData, ...stock },
      });
      customChanges = await saveCustomFields(tx, {
        orgId,
        entityType: "component",
        entityId: existingComponent.id,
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
      before: toRecord(existingComponent),
      after: toRecord(updated),
      customFields: customChanges,
      details: { name: updated.name },
    });

    await invalidateCacheByPrefix("components_all");

    return NextResponse.json(updated, { status: 200 });
  } catch (e: any) {
    const denied = apiErrorResponse(e);
    if (denied) return denied;
    if (isRequestRefusal(e)) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    logger.error("PUT /api/components/[id] error", { error: e });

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

// DELETE /api/components/[id]
export async function DELETE(req: NextRequest, { params }: RouteParams) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;
    const authUser = await requirePermission("component:delete");
    await requireWritableOrg(authUser);

    const { id } = await params;
    const orgCtx = await getOrganizationContext();
    const orgId = orgCtx?.organization?.id;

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
        where: { id },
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

    await invalidateCacheByPrefix("components_all");

    return NextResponse.json(
      { message: "Component deleted successfully" },
      { status: 200 },
    );
  } catch (e: any) {
    const denied = apiErrorResponse(e);
    if (denied) return denied;
    logger.error("DELETE /api/components/[id] error", { error: e });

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
