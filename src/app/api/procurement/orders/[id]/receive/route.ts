import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import {
  requirePermission,
  requireNotDemoMode,
  requireFeature,
  requireWritableOrg,
} from "@/lib/api-auth";
import { AppError, apiErrorResponse } from "@/lib/errors";
import { createAuditLog, AUDIT_ACTIONS } from "@/lib/audit-log";
import {
  getOrganizationContext,
  scopeToOrganization,
} from "@/lib/organization-context";
import { assertCapacity } from "@/lib/tenant-limits";
import { findStatusId, STATUS } from "@/lib/asset-status";
import { invalidateCacheByPrefix } from "@/lib/cache";
import { logger } from "@/lib/logger";
import { validateBody } from "@/lib/validation";
import { isTransactionConflict } from "@/lib/db-errors";
import { randomUUID } from "node:crypto";
import { receiveGoodsSchema } from "@/lib/procurement-receipt";

interface RouteParams {
  params: Promise<{ id: string }>;
}

// Orders that are cancelled or already fully received take no more goods.
const RECEIVABLE_STATUSES = [
  "draft",
  "sent",
  "acknowledged",
  "partially_received",
];

// POST /api/procurement/orders/[id]/receive - Record goods receipt
export async function POST(req: NextRequest, { params }: RouteParams) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;

    const { id } = await params;
    const user = await requirePermission("procurement:receive");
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

    const body = await req.json();
    const validated = validateBody(receiveGoodsSchema, body);
    if (validated instanceof NextResponse) return validated;

    // One total per item, updated in id order: two receipts that touch the
    // same lines always lock the rows in the same order, so they cannot
    // deadlock, and a line that appears twice is checked once with its sum.
    const receivedByItem = new Map<string, number>();
    for (const item of validated.items) {
      receivedByItem.set(
        item.itemId,
        (receivedByItem.get(item.itemId) ?? 0) + item.receivedQty,
      );
    }
    const orderedTotals = [...receivedByItem.entries()].sort(([a], [b]) =>
      a.localeCompare(b),
    );

    const result = await prisma.$transaction(async (tx) => {
      // Everything below is read inside the transaction so a concurrent
      // receipt or cancellation cannot slip between the checks and the writes.
      const purchaseOrder = await tx.purchaseOrder.findFirst({
        where: scopeToOrganization({ id }, orgId),
        select: {
          id: true,
          poNumber: true,
          status: true,
          purchaseRequestId: true,
        },
      });

      if (!purchaseOrder) {
        throw new AppError("Purchase order not found", 404);
      }

      if (!RECEIVABLE_STATUSES.includes(purchaseOrder.status)) {
        throw new AppError(
          "This purchase order can no longer receive goods",
          409,
        );
      }

      // Receipts for the orders of one request take turns, so the one that
      // completes the last order sees the others as complete.
      const { purchaseRequestId } = purchaseOrder;
      if (purchaseRequestId) {
        await tx.purchaseRequest.updateMany({
          where: { id: purchaseRequestId, organizationId: orgId },
          data: { updatedAt: new Date() },
        });
      }

      const requestItems = await tx.purchaseRequestItem.findMany({
        where: { purchaseOrderId: id },
      });

      // All item IDs must be lines of this order
      for (const receiveItem of validated.items) {
        if (!requestItems.some((item) => item.id === receiveItem.itemId)) {
          throw new AppError(
            `Item ${receiveItem.itemId} does not belong to this purchase order`,
            400,
          );
        }
      }

      // Raise each line only while it stays within the ordered quantity. The
      // condition is evaluated by the database on the current row, so two
      // concurrent receipts cannot both pass.
      for (const [itemId, receivedQty] of orderedTotals) {
        const line = requestItems.find((item) => item.id === itemId);
        if (!line) continue;
        const raised = await tx.purchaseRequestItem.updateMany({
          where: {
            id: line.id,
            purchaseRequestId: line.purchaseRequestId,
            receivedQuantity: { lte: line.quantity - receivedQty },
          },
          data: { receivedQuantity: { increment: receivedQty } },
        });
        if (raised.count !== 1) {
          throw new AppError(
            "Received quantity would exceed the ordered quantity",
            409,
          );
        }
      }

      const goodsReceipt = await tx.goodsReceipt.create({
        data: {
          purchaseOrderId: id,
          receivedBy: user.id!,
          notes: validated.notes ?? null,
          items: validated.items.map((item) => ({
            itemId: item.itemId,
            receivedQty: item.receivedQty,
            condition: item.condition,
          })),
        },
      });

      const updatedItems = await tx.purchaseRequestItem.findMany({
        where: { purchaseOrderId: id },
      });

      const allFullyReceived = updatedItems.every(
        (item) => item.receivedQuantity >= item.quantity,
      );

      const newStatus = allFullyReceived ? "received" : "partially_received";

      const statusUpdated = await tx.purchaseOrder.updateMany({
        where: {
          id,
          organizationId: orgId,
          status: { in: RECEIVABLE_STATUSES },
        },
        data: { status: newStatus },
      });
      if (statusUpdated.count !== 1) {
        throw new AppError(
          "This purchase order can no longer receive goods",
          409,
        );
      }

      if (newStatus === "received" && purchaseRequestId) {
        const openOrders = await tx.purchaseOrder.count({
          where: {
            purchaseRequestId,
            status: { notIn: ["received", "cancelled"] },
          },
        });
        if (openOrders === 0) {
          await tx.purchaseRequest.updateMany({
            where: {
              id: purchaseRequestId,
              organizationId: orgId,
              status: "ordered",
            },
            data: { status: "received" },
          });
        }
      }

      // Auto-create assets for items with entityType === 'asset'
      const createdAssets = [];

      // One asset is created per received unit of an asset line; the whole
      // receipt must fit under the organization lock before any is written.
      const assetUnits = validated.items.reduce((sum, receiveItem) => {
        const requestItem = requestItems.find(
          (ri) => ri.id === receiveItem.itemId,
        );
        return requestItem?.entityType === "asset"
          ? sum + receiveItem.receivedQty
          : sum;
      }, 0);
      let availableId: string | null = null;
      if (assetUnits > 0) {
        await assertCapacity(tx, orgId, "assets", assetUnits);
        availableId = await findStatusId(tx, orgId, STATUS.available);
      }

      for (const receiveItem of validated.items) {
        const requestItem = requestItems.find(
          (ri) => ri.id === receiveItem.itemId,
        );
        if (!requestItem || requestItem.entityType !== "asset") continue;

        for (let i = 0; i < receiveItem.receivedQty; i++) {
          // The random part keeps tags unique across receipts that happen in
          // the same millisecond.
          const assetTag = `AUTO-${Date.now()}-${randomUUID().slice(0, 8)}`;
          const asset = await tx.asset.create({
            data: {
              assetname: requestItem.description,
              assettag: assetTag,
              serialnumber: `${assetTag}-SN`,
              purchaseprice: requestItem.estimatedUnitCost,
              purchasedate: new Date(),
              statustypeid: availableId,
              organizationId: orgId,
              creation_date: new Date(),
            },
          });
          createdAssets.push(asset);
        }
      }

      return {
        goodsReceipt,
        newStatus,
        createdAssets,
        poNumber: purchaseOrder.poNumber,
      };
    });

    // Audit log for goods receipt
    await createAuditLog({
      userId: user.id!,
      action: "RECEIVE_GOODS",
      entity: "goods_receipt",
      entityId: result.goodsReceipt.id,
      details: {
        purchaseOrderId: id,
        poNumber: result.poNumber,
        itemCount: validated.items.length,
        newPoStatus: result.newStatus,
      },
    });

    // Audit log for each auto-created asset
    for (const asset of result.createdAssets) {
      await createAuditLog({
        userId: user.id!,
        action: AUDIT_ACTIONS.CREATE,
        entity: "asset",
        entityId: asset.assetid,
        details: {
          assetname: asset.assetname,
          assettag: asset.assettag,
          source: "procurement_auto_create",
          purchaseOrderId: id,
          goodsReceiptId: result.goodsReceipt.id,
        },
      });
    }

    if (result.createdAssets.length > 0) {
      await invalidateCacheByPrefix("assets_all").catch(() => {});
      await invalidateCacheByPrefix("asset_count").catch(() => {});
      await invalidateCacheByPrefix("asset_status_distribution").catch(
        () => {},
      );
    }

    return NextResponse.json(
      {
        goodsReceipt: result.goodsReceipt,
        purchaseOrderStatus: result.newStatus,
        createdAssets: result.createdAssets,
      },
      { status: 201 },
    );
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
        { error: "Another receipt is in progress, please retry" },
        { status: 409 },
      );
    }
    logger.error("POST /api/procurement/orders/[id]/receive error", { error });
    return NextResponse.json(
      { error: "Failed to record goods receipt" },
      { status: 500 },
    );
  }
}

export const dynamic = "force-dynamic";
