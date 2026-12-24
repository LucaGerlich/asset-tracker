import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import {
  requirePermission,
  isAdminActor,
  requireNotDemoMode,
  requireFeature,
  requireWritableOrg,
  hasEffectivePermission,
} from "@/lib/api-auth";
import { AppError, apiErrorResponse } from "@/lib/errors";
import {
  findForeignReference,
  foreignReferenceError,
} from "@/lib/org-references";
import { createAuditLog, AUDIT_ACTIONS } from "@/lib/audit-log";
import {
  getOrganizationContext,
  scopeToOrganization,
} from "@/lib/organization-context";
import { logger } from "@/lib/logger";
import { visibleRequestsWhere } from "@/lib/procurement-access";
import { validateBody } from "@/lib/validation";
import { z } from "zod";

interface RouteParams {
  params: Promise<{ id: string }>;
}

const updatePurchaseRequestSchema = z.object({
  title: z.string().min(1).max(255).optional(),
  description: z.string().nullish(),
  priority: z.string().max(20).optional(),
  departmentId: z.string().uuid().nullable().optional(),
  notes: z.string().nullish(),
  items: z
    .array(
      z.object({
        id: z.string().uuid().optional(),
        entityType: z.string().max(30).default("other"),
        description: z.string().min(1).max(500),
        quantity: z.number().int().min(1).default(1),
        estimatedUnitCost: z.number().min(0).optional(),
        supplierId: z.string().uuid().nullable().optional(),
        notes: z.string().nullish(),
      }),
    )
    .min(1)
    .optional(),
});

// GET /api/procurement/requests/[id] - Get single purchase request
export async function GET(req: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params;
    const user = await requirePermission("procurement:view");
    // Addresses belong to the user list; everyone else gets names.
    const showEmail = await hasEffectivePermission(user, "user:view");

    const orgContext = await getOrganizationContext();
    const orgId = orgContext?.organization?.id;

    const purchaseRequest = await prisma.purchaseRequest.findFirst({
      where: scopeToOrganization(
        { id, ...(await visibleRequestsWhere(user)) },
        orgId,
      ),
      include: {
        items: {
          include: {
            supplier: {
              select: { supplierid: true, suppliername: true },
            },
          },
        },
        requester: {
          select: {
            userid: true,
            firstname: true,
            lastname: true,
            email: showEmail,
          },
        },
        approver: {
          select: {
            userid: true,
            firstname: true,
            lastname: true,
            email: showEmail,
          },
        },
        department: {
          select: { id: true, name: true },
        },
        purchaseOrders: {
          select: { id: true, poNumber: true, status: true },
          orderBy: { poNumber: "asc" },
        },
      },
    });

    if (!purchaseRequest) {
      return NextResponse.json(
        { error: "Purchase request not found" },
        { status: 404 },
      );
    }

    return NextResponse.json(purchaseRequest);
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    logger.error("GET /api/procurement/requests/[id] error", { error });
    return NextResponse.json(
      { error: "Failed to fetch purchase request" },
      { status: 500 },
    );
  }
}

// PUT /api/procurement/requests/[id] - Update a draft purchase request
export async function PUT(req: NextRequest, { params }: RouteParams) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;

    const { id } = await params;
    const user = await requirePermission("procurement:create");
    await requireWritableOrg(user);
    await requireFeature(user, "procurement");

    const orgContext = await getOrganizationContext();
    const orgId = orgContext?.organization?.id;

    const existing = await prisma.purchaseRequest.findFirst({
      where: scopeToOrganization({ id }, orgId),
      include: { items: true },
    });

    if (!existing) {
      return NextResponse.json(
        { error: "Purchase request not found" },
        { status: 404 },
      );
    }

    if (existing.status !== "draft") {
      return NextResponse.json(
        { error: "Only draft requests can be updated" },
        { status: 400 },
      );
    }

    // Only requester or admin can update
    if (existing.requesterId !== user.id && !isAdminActor(user)) {
      return NextResponse.json(
        { error: "Only the requester or an admin can update this request" },
        { status: 403 },
      );
    }

    const body = await req.json();
    const validated = validateBody(updatePurchaseRequestSchema, body);
    if (validated instanceof NextResponse) return validated;

    const foreign = await findForeignReference(orgId, {
      department: validated.departmentId,
      supplier: validated.items?.flatMap((item) => item.supplierId ?? []),
    });
    if (foreign) {
      return NextResponse.json(foreignReferenceError(foreign), {
        status: 400,
      });
    }

    // Calculate new estimated total if items are provided
    let computedTotal: number | undefined;
    if (validated.items) {
      computedTotal = validated.items.reduce((sum, item) => {
        if (item.estimatedUnitCost != null) {
          return sum + item.quantity * item.estimatedUnitCost;
        }
        return sum;
      }, 0);
    }

    const updatedRequest = await prisma.$transaction(async (tx) => {
      // Checks the status again and locks the row: a submit that runs at the
      // same time comes either before this edit or after it.
      const { count } = await tx.purchaseRequest.updateMany({
        where: { id, status: "draft" },
        data: {
          ...(validated.title !== undefined && { title: validated.title }),
          ...(validated.description !== undefined && {
            description: validated.description,
          }),
          ...(validated.priority !== undefined && {
            priority: validated.priority,
          }),
          ...(validated.departmentId !== undefined && {
            departmentId: validated.departmentId,
          }),
          ...(validated.notes !== undefined && { notes: validated.notes }),
          ...(computedTotal !== undefined && {
            estimatedTotal: computedTotal,
          }),
          updatedAt: new Date(),
        },
      });
      if (count === 0) {
        throw new AppError("This request is no longer a draft", 409);
      }

      // If items are provided, replace all items
      if (validated.items) {
        await tx.purchaseRequestItem.deleteMany({
          where: { purchaseRequestId: id },
        });
        await tx.purchaseRequestItem.createMany({
          data: validated.items.map((item) => ({
            purchaseRequestId: id,
            entityType: item.entityType,
            description: item.description,
            quantity: item.quantity,
            estimatedUnitCost: item.estimatedUnitCost ?? null,
            supplierId: item.supplierId ?? null,
            notes: item.notes ?? null,
          })),
        });
      }

      return tx.purchaseRequest.findUniqueOrThrow({
        where: { id },
        include: {
          items: {
            include: {
              supplier: {
                select: { supplierid: true, suppliername: true },
              },
            },
          },
          requester: {
            select: {
              userid: true,
              firstname: true,
              lastname: true,
              email: true,
            },
          },
        },
      });
    });

    await createAuditLog({
      userId: user.id!,
      action: AUDIT_ACTIONS.UPDATE,
      entity: "purchase_request",
      entityId: id,
      details: {
        title: updatedRequest.title,
        updatedFields: Object.keys(validated),
      },
    });

    return NextResponse.json(updatedRequest);
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    if (error instanceof AppError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.statusCode },
      );
    }
    logger.error("PUT /api/procurement/requests/[id] error", { error });
    return NextResponse.json(
      { error: "Failed to update purchase request" },
      { status: 500 },
    );
  }
}

// DELETE /api/procurement/requests/[id] - Delete a draft purchase request
export async function DELETE(req: NextRequest, { params }: RouteParams) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;

    const { id } = await params;
    const user = await requirePermission("procurement:create");
    await requireWritableOrg(user);

    const orgContext = await getOrganizationContext();
    const orgId = orgContext?.organization?.id;

    const existing = await prisma.purchaseRequest.findFirst({
      where: scopeToOrganization({ id }, orgId),
    });

    if (!existing) {
      return NextResponse.json(
        { error: "Purchase request not found" },
        { status: 404 },
      );
    }

    if (existing.status !== "draft") {
      return NextResponse.json(
        { error: "Only draft requests can be deleted" },
        { status: 400 },
      );
    }

    // Only requester or admin can delete
    if (existing.requesterId !== user.id && !isAdminActor(user)) {
      return NextResponse.json(
        { error: "Only the requester or an admin can delete this request" },
        { status: 403 },
      );
    }

    const { count } = await prisma.purchaseRequest.deleteMany({
      where: { id, status: "draft" },
    });
    if (count === 0) {
      return NextResponse.json(
        { error: "This request is no longer a draft" },
        { status: 409 },
      );
    }

    await createAuditLog({
      userId: user.id!,
      action: AUDIT_ACTIONS.DELETE,
      entity: "purchase_request",
      entityId: id,
      details: { title: existing.title },
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    logger.error("DELETE /api/procurement/requests/[id] error", { error });
    return NextResponse.json(
      { error: "Failed to delete purchase request" },
      { status: 500 },
    );
  }
}

export const dynamic = "force-dynamic";
