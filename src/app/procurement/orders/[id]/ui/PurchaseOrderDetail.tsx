"use client";

import { DetailSkeleton } from "@/components/skeletons/DetailSkeleton";
import { useState, useEffect, useCallback } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "sonner";
import {
  buildReceivePayload,
  toOrderDetailView,
  type ApiPurchaseOrderDetail,
  type OrderDetailView,
  type ReceiptLineEntry,
} from "../../orderViews";
import {
  Loader2,
  FileText,
  Download,
  Package,
  ArrowLeft,
  ClipboardCheck,
} from "lucide-react";
import { readApiError } from "../../../apiError";

const formatCurrency = (amount: number): string =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(
    amount,
  );

const CONDITION_OPTIONS = [
  { value: "good", label: "Good" },
  { value: "damaged", label: "Damaged" },
  { value: "defective", label: "Defective" },
];

function getStatusBadge(status: string) {
  switch (status) {
    case "draft":
      return (
        <Badge className="bg-secondary text-secondary-foreground dot-gray">
          Draft
        </Badge>
      );
    case "sent":
      return (
        <Badge className="bg-secondary text-secondary-foreground dot-blue">
          Sent
        </Badge>
      );
    case "acknowledged":
      return (
        <Badge className="bg-secondary text-secondary-foreground dot-amber">
          Acknowledged
        </Badge>
      );
    case "partially_received":
      return (
        <Badge className="bg-secondary text-secondary-foreground dot-amber">
          Partially Received
        </Badge>
      );
    case "received":
      return (
        <Badge className="bg-secondary text-secondary-foreground dot-green">
          Received
        </Badge>
      );
    case "cancelled":
      return (
        <Badge className="bg-secondary text-secondary-foreground dot-red">
          Cancelled
        </Badge>
      );
    default:
      return <Badge variant="secondary">{status}</Badge>;
  }
}

export default function PurchaseOrderDetail({
  canReceive,
}: {
  canReceive: boolean;
}) {
  const params = useParams();
  const orderId = params.id as string;

  const [order, setOrder] = useState<OrderDetailView | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [receiptDialogOpen, setReceiptDialogOpen] = useState(false);
  const [receiptLines, setReceiptLines] = useState<ReceiptLineEntry[]>([]);
  const [receiptNotes, setReceiptNotes] = useState("");
  const [isSubmittingReceipt, setIsSubmittingReceipt] = useState(false);

  const fetchOrder = useCallback(async () => {
    setIsLoading(true);
    try {
      const response = await fetch(`/api/procurement/orders/${orderId}`);
      if (!response.ok) {
        toast.error(
          await readApiError(response, "Failed to fetch purchase order"),
        );
        return;
      }
      const data: ApiPurchaseOrderDetail = await response.json();
      setOrder(toOrderDetailView(data));
    } catch (err) {
      console.error("Failed to connect to the server", err);
      toast.error("Failed to connect to the server");
    } finally {
      setIsLoading(false);
    }
  }, [orderId]);

  useEffect(() => {
    fetchOrder();
  }, [fetchOrder]);

  const openReceiptDialog = () => {
    if (!order) return;

    const lines: ReceiptLineEntry[] = order.items.map((item) => {
      const remaining = item.quantity - (item.receivedQuantity ?? 0);
      return {
        itemId: item.id,
        description: item.description,
        maxQuantity: Math.max(0, remaining),
        quantityReceived: Math.max(0, remaining),
        condition: "good",
      };
    });

    setReceiptLines(lines);
    setReceiptNotes("");
    setReceiptDialogOpen(true);
  };

  const handleReceiptLineChange = (
    itemId: string,
    field: "quantityReceived" | "condition",
    value: string | number,
  ) => {
    setReceiptLines((prev) =>
      prev.map((line) =>
        line.itemId === itemId ? { ...line, [field]: value } : line,
      ),
    );
  };

  const handleSubmitReceipt = async () => {
    const hasAnyQuantity = receiptLines.some((l) => l.quantityReceived > 0);
    if (!hasAnyQuantity) {
      toast.error(
        "At least one item must have a received quantity greater than 0",
      );
      return;
    }

    for (const line of receiptLines) {
      if (line.quantityReceived > line.maxQuantity) {
        toast.error(
          `Received quantity for "${line.description}" exceeds remaining quantity`,
        );
        return;
      }
      if (line.quantityReceived < 0) {
        toast.error("Received quantity cannot be negative");
        return;
      }
    }

    setIsSubmittingReceipt(true);
    try {
      const payload = buildReceivePayload(receiptLines, receiptNotes);

      const response = await fetch(
        `/api/procurement/orders/${orderId}/receive`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );

      if (!response.ok) {
        toast.error(await readApiError(response, "Failed to record receipt"));
        return;
      }

      toast.success("Goods receipt recorded successfully");
      setReceiptDialogOpen(false);
      fetchOrder();
    } catch (err) {
      console.error("Failed to connect to the server", err);
      toast.error("Failed to connect to the server");
    } finally {
      setIsSubmittingReceipt(false);
    }
  };

  if (isLoading) {
    return <DetailSkeleton header={false} photo={false} />;
  }

  if (!order) {
    return (
      <div className="flex flex-col items-center justify-center py-12 text-center">
        <FileText className="text-muted-foreground mb-4 h-12 w-12" />
        <h3 className="text-lg font-medium">Purchase order not found</h3>
        <Button asChild className="mt-4" variant="outline">
          <Link href="/procurement/orders">Back to Purchase Orders</Link>
        </Button>
      </div>
    );
  }

  const hasOutstandingItems = order.items.some(
    (item) => (item.receivedQuantity ?? 0) < item.quantity,
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-title flex items-center gap-2">
            <FileText className="h-6 w-6" />
            {order.poNumber}
          </h1>
          <div className="mt-2 flex items-center gap-2">
            {getStatusBadge(order.status)}
            {order.supplierName && (
              <span className="text-muted-foreground text-sm">
                Supplier: {order.supplierName}
              </span>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" asChild>
            <Link href="/procurement/orders">
              <ArrowLeft className="mr-2 h-4 w-4" />
              Back
            </Link>
          </Button>
          <Button
            variant="outline"
            onClick={() =>
              window.open(`/api/procurement/orders/${orderId}/pdf`, "_blank")
            }
          >
            <Download className="mr-2 h-4 w-4" />
            Download PDF
          </Button>
          {canReceive &&
            hasOutstandingItems &&
            order.status !== "received" &&
            order.status !== "cancelled" && (
              <Button onClick={openReceiptDialog}>
                <Package className="mr-2 h-4 w-4" />
                Record Receipt
              </Button>
            )}
        </div>
      </div>

      {/* Order info */}
      <Card>
        <CardHeader>
          <CardTitle>Order Information</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <p className="text-muted-foreground text-sm">PO Number</p>
              <p className="font-mono font-medium">{order.poNumber}</p>
            </div>
            <div>
              <p className="text-muted-foreground text-sm">Supplier</p>
              <p className="font-medium">{order.supplierName || "-"}</p>
            </div>
            <div>
              <p className="text-muted-foreground text-sm">Total</p>
              <p className="font-medium">{formatCurrency(order.total)}</p>
            </div>
            <div>
              <p className="text-muted-foreground text-sm">Created</p>
              <p className="font-medium">
                {new Date(order.createdAt).toLocaleDateString()}
              </p>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Line items */}
      <Card>
        <CardHeader>
          <CardTitle>Line Items</CardTitle>
          <CardDescription>
            Items included in this purchase order
          </CardDescription>
        </CardHeader>
        <CardContent>
          {order.items.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              No line items are linked to this order.
              {order.status !== "received" &&
                order.status !== "cancelled" &&
                " Goods cannot be received against it, so add delivered items to the inventory by hand."}
            </p>
          ) : (
            <div className="shadow-border rounded-md">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Entity Type</TableHead>
                    <TableHead>Description</TableHead>
                    <TableHead className="text-right">Ordered Qty</TableHead>
                    <TableHead className="text-right">Unit Cost</TableHead>
                    <TableHead className="text-right">Total</TableHead>
                    <TableHead className="text-right">Received Qty</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {order.items.map((item) => (
                    <TableRow key={item.id}>
                      <TableCell>
                        <Badge variant="outline" className="capitalize">
                          {item.entityType}
                        </Badge>
                      </TableCell>
                      <TableCell className="font-medium">
                        {item.description}
                      </TableCell>
                      <TableCell className="text-right">
                        {item.quantity}
                      </TableCell>
                      <TableCell className="text-right">
                        {formatCurrency(item.estimatedUnitCost)}
                      </TableCell>
                      <TableCell className="text-right">
                        {formatCurrency(item.quantity * item.estimatedUnitCost)}
                      </TableCell>
                      <TableCell className="text-right">
                        <span
                          className={
                            (item.receivedQuantity ?? 0) >= item.quantity
                              ? "font-medium"
                              : ""
                          }
                        >
                          {item.receivedQuantity ?? 0} / {item.quantity}
                        </span>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Goods Receipt History */}
      {order.goodsReceipts.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <ClipboardCheck className="h-5 w-5" />
              Goods Receipt History
            </CardTitle>
            <CardDescription>
              {order.goodsReceipts.length} receipt
              {order.goodsReceipts.length !== 1 ? "s" : ""} recorded
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {order.goodsReceipts.map((receipt, index) => (
              <div
                key={receipt.id}
                className="shadow-border space-y-2 rounded-lg p-4"
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium">
                    Receipt #{order.goodsReceipts.length - index}
                  </span>
                  <span className="text-muted-foreground text-sm">
                    {new Date(receipt.receivedAt).toLocaleString()}
                    {receipt.receivedByName && (
                      <> by {receipt.receivedByName}</>
                    )}
                  </span>
                </div>
                {receipt.notes && (
                  <p className="text-muted-foreground text-sm">
                    {receipt.notes}
                  </p>
                )}
                <div className="text-sm">
                  {receipt.items.map((ri) => {
                    const matchedItem = order.items.find(
                      (oi) => oi.id === ri.itemId,
                    );
                    return (
                      <div
                        key={ri.itemId}
                        className="flex items-center gap-4 py-1"
                      >
                        <span className="flex-1">
                          {matchedItem?.description || ri.itemId}
                        </span>
                        <span>Qty: {ri.receivedQty}</span>
                        <Badge
                          className={
                            ri.condition === "good"
                              ? "dot-green"
                              : ri.condition === "damaged"
                                ? "dot-amber"
                                : "dot-red"
                          }
                        >
                          {ri.condition}
                        </Badge>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {/* Record Receipt Dialog */}
      <Dialog open={receiptDialogOpen} onOpenChange={setReceiptDialogOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Record Goods Receipt</DialogTitle>
            <DialogDescription>
              Enter the quantity received and condition for each item.
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-96 space-y-4 overflow-y-auto">
            {receiptLines.map((line) => (
              <div
                key={line.itemId}
                className="shadow-border space-y-2 rounded-lg p-3"
              >
                <p className="text-sm font-medium">{line.description}</p>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label>Qty Received (max: {line.maxQuantity})</Label>
                    <Input
                      type="number"
                      min={0}
                      max={line.maxQuantity}
                      value={line.quantityReceived}
                      onChange={(e) =>
                        handleReceiptLineChange(
                          line.itemId,
                          "quantityReceived",
                          parseInt(e.target.value, 10) || 0,
                        )
                      }
                      disabled={isSubmittingReceipt}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label>Condition</Label>
                    <Select
                      value={line.condition}
                      onValueChange={(value) =>
                        handleReceiptLineChange(line.itemId, "condition", value)
                      }
                      disabled={isSubmittingReceipt}
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {CONDITION_OPTIONS.map((opt) => (
                          <SelectItem key={opt.value} value={opt.value}>
                            {opt.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              </div>
            ))}
            <div className="space-y-1">
              <Label htmlFor="receipt-notes">Notes</Label>
              <Textarea
                id="receipt-notes"
                placeholder="Any notes about this delivery..."
                value={receiptNotes}
                onChange={(e) => setReceiptNotes(e.target.value)}
                rows={2}
                disabled={isSubmittingReceipt}
              />
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setReceiptDialogOpen(false)}
              disabled={isSubmittingReceipt}
            >
              Cancel
            </Button>
            <Button
              onClick={handleSubmitReceipt}
              disabled={isSubmittingReceipt}
            >
              {isSubmittingReceipt ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Package className="mr-2 h-4 w-4" />
              )}
              Record Receipt
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
