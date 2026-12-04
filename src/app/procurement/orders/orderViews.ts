import type { ReceiveGoodsInput } from "@/lib/procurement-receipt";

// Shapes of what /api/procurement/orders and /api/procurement/orders/[id]
// return. Prisma Decimal columns arrive as strings in JSON.

interface ApiSupplierRef {
  supplierid: string;
  suppliername: string;
}

export interface ApiPurchaseOrderListItem {
  id: string;
  poNumber: string;
  supplier: ApiSupplierRef | null;
  status: string;
  totalAmount: string | number | null;
  createdAt: string;
  updatedAt: string;
}

interface ApiRequestItem {
  id: string;
  entityType: string;
  description: string;
  quantity: number;
  estimatedUnitCost: string | number | null;
  receivedQuantity: number;
}

interface ApiGoodsReceipt {
  id: string;
  receivedAt: string;
  notes: string | null;
  // Stored as JSON, so it is validated before use.
  items: unknown;
  receiver: { firstname: string; lastname: string } | null;
}

export interface ApiPurchaseOrderDetail extends ApiPurchaseOrderListItem {
  purchaseRequestId: string | null;
  purchaseRequest: { items: ApiRequestItem[] } | null;
  goodsReceipts: ApiGoodsReceipt[];
}

export interface OrderListRow {
  id: string;
  poNumber: string;
  supplierName: string | null;
  status: string;
  total: number;
  createdAt: string;
}

export interface OrderItemView {
  id: string;
  entityType: string;
  description: string;
  quantity: number;
  estimatedUnitCost: number;
  receivedQuantity: number;
}

export interface GoodsReceiptItemView {
  itemId: string;
  receivedQty: number;
  condition: string;
}

export interface GoodsReceiptView {
  id: string;
  receivedAt: string;
  receivedByName: string | null;
  notes: string | null;
  items: GoodsReceiptItemView[];
}

export interface OrderDetailView extends OrderListRow {
  items: OrderItemView[];
  goodsReceipts: GoodsReceiptView[];
}

export interface ReceiptLineEntry {
  itemId: string;
  description: string;
  maxQuantity: number;
  quantityReceived: number;
  condition: string;
}

const toNumber = (value: string | number | null | undefined): number => {
  if (value === null || value === undefined) return 0;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

export function toOrderListRow(order: ApiPurchaseOrderListItem): OrderListRow {
  return {
    id: order.id,
    poNumber: order.poNumber,
    supplierName: order.supplier?.suppliername ?? null,
    status: order.status,
    total: toNumber(order.totalAmount),
    createdAt: order.createdAt,
  };
}

function parseReceiptItems(raw: unknown): GoodsReceiptItemView[] {
  if (!Array.isArray(raw)) return [];
  const items: GoodsReceiptItemView[] = [];
  for (const entry of raw) {
    if (typeof entry !== "object" || entry === null) continue;
    const { itemId, receivedQty, condition } = entry as Record<string, unknown>;
    if (typeof itemId !== "string") continue;
    items.push({
      itemId,
      receivedQty: typeof receivedQty === "number" ? receivedQty : 0,
      condition: typeof condition === "string" ? condition : "good",
    });
  }
  return items;
}

export function toOrderDetailView(
  order: ApiPurchaseOrderDetail,
): OrderDetailView {
  return {
    ...toOrderListRow(order),
    items: (order.purchaseRequest?.items ?? []).map((item) => ({
      id: item.id,
      entityType: item.entityType,
      description: item.description,
      quantity: item.quantity,
      estimatedUnitCost: toNumber(item.estimatedUnitCost),
      receivedQuantity: item.receivedQuantity ?? 0,
    })),
    goodsReceipts: (order.goodsReceipts ?? []).map((receipt) => ({
      id: receipt.id,
      receivedAt: receipt.receivedAt,
      receivedByName: receipt.receiver
        ? `${receipt.receiver.firstname} ${receipt.receiver.lastname}`.trim()
        : null,
      notes: receipt.notes,
      items: parseReceiptItems(receipt.items),
    })),
  };
}

export function buildReceivePayload(
  lines: Pick<ReceiptLineEntry, "itemId" | "quantityReceived" | "condition">[],
  notes: string,
): ReceiveGoodsInput {
  const trimmedNotes = notes.trim();
  return {
    items: lines
      .filter((line) => line.quantityReceived > 0)
      .map((line) => ({
        itemId: line.itemId,
        receivedQty: line.quantityReceived,
        condition: line.condition,
      })),
    ...(trimmedNotes ? { notes: trimmedNotes } : {}),
  };
}
