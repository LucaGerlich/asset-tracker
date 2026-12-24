import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import {
  requirePermission,
  requireNotDemoMode,
  requireFeature,
  requireWritableOrg,
} from "@/lib/api-auth";
import { AppError, apiErrorResponse } from "@/lib/errors";
import { createAuditLog } from "@/lib/audit-log";
import {
  getOrganizationContext,
  scopeToOrganization,
} from "@/lib/organization-context";
import { generatePONumber } from "@/lib/po-number";
import { logger } from "@/lib/logger";
import { isTransactionConflict } from "@/lib/db-errors";

interface RouteParams {
  params: Promise<{ id: string }>;
}

// POST /api/procurement/requests/[id]/generate-po - Generate purchase order(s) from an approved request
export async function POST(req: NextRequest, { params }: RouteParams) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;

    const { id } = await params;
    const user = await requirePermission("procurement:manage_orders");
    await requireWritableOrg(user);
    await requireFeature(user, "procurement");

    const orgContext = await getOrganizationContext();
    const orgId = orgContext?.organization?.id;

    if (!orgId) {
      return NextResponse.json(
        { error: "Organization context required" },
        { status: 400 },
      );
    }

    const existing = await prisma.purchaseRequest.findFirst({
      where: scopeToOrganization({ id }, orgId),
      include: {
        items: {
          include: {
            supplier: {
              select: { supplierid: true, suppliername: true },
            },
          },
        },
      },
    });

    if (!existing) {
      return NextResponse.json(
        { error: "Purchase request not found" },
        { status: 404 },
      );
    }

    // Group items by supplier (null supplier is a separate group)
    const supplierGroups = new Map<string | null, typeof existing.items>();
    for (const item of existing.items) {
      const key = item.supplierId;
      const group = supplierGroups.get(key) ?? [];
      group.push(item);
      supplierGroups.set(key, group);
    }

    // Serializable isolation + a small retry loop: PO numbers are generated
    // from a max-sequence read, so concurrent generations can collide on the
    // unique poNumber. On a serialization abort (P2034) or unique collision
    // (P2002) we simply re-run the whole transaction with a fresh read.
    const runGeneration = () =>
      prisma.$transaction(
        async (tx) => {
          // Claim the request first: only one concurrent generation can move
          // it from approved to ordered.
          const claimed = await tx.purchaseRequest.updateMany({
            where: { id, organizationId: orgId, status: "approved" },
            data: { status: "ordered" },
          });
          if (claimed.count !== 1) {
            throw new AppError(
              "This request has already been ordered or is no longer approved",
              409,
            );
          }

          const pos = [];

          for (const [supplierId, items] of supplierGroups) {
            // Pass tx so each PO's sequence read sees the ones created earlier
            // in this same transaction.
            const poNumber = await generatePONumber(orgId, tx);

            // Calculate total for this PO
            const totalAmount = items.reduce((sum, item) => {
              if (item.estimatedUnitCost != null) {
                return sum + item.quantity * Number(item.estimatedUnitCost);
              }
              return sum;
            }, 0);

            const po = await tx.purchaseOrder.create({
              data: {
                poNumber,
                purchaseRequestId: id,
                supplierId: supplierId ?? null,
                organizationId: orgId,
                status: "draft",
                totalAmount,
              },
              include: {
                supplier: {
                  select: { supplierid: true, suppliername: true },
                },
              },
            });

            await tx.purchaseRequestItem.updateMany({
              where: { id: { in: items.map((item) => item.id) } },
              data: { purchaseOrderId: po.id },
            });

            pos.push(po);
          }

          return pos;
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );

    let createdPOs;
    for (let attempt = 0; ; attempt++) {
      try {
        createdPOs = await runGeneration();
        break;
      } catch (err) {
        const retryable =
          (err instanceof Prisma.PrismaClientKnownRequestError &&
            err.code === "P2002") ||
          isTransactionConflict(err);
        if (retryable && attempt < 3) {
          continue;
        }
        throw err;
      }
    }

    // Audit log for each created PO
    for (const po of createdPOs) {
      await createAuditLog({
        userId: user.id!,
        action: "GENERATE_PO",
        entity: "purchase_order",
        entityId: po.id,
        details: {
          poNumber: po.poNumber,
          purchaseRequestId: id,
          purchaseRequestTitle: existing.title,
          supplierId: po.supplierId,
        },
      });
    }

    return NextResponse.json(createdPOs, { status: 201 });
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    if (error instanceof AppError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.statusCode },
      );
    }
    if (isTransactionConflict(error)) {
      return NextResponse.json(
        { error: "Another order is being generated, please retry" },
        { status: 409 },
      );
    }
    logger.error("POST /api/procurement/requests/[id]/generate-po error", {
      error,
    });
    return NextResponse.json(
      { error: "Failed to generate purchase order" },
      { status: 500 },
    );
  }
}

export const dynamic = "force-dynamic";
