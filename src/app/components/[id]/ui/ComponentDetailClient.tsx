"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "sonner";
import { useConfirm } from "@/components/ConfirmDialog";

interface Asset {
  assetid: string;
  assetname: string;
  assettag: string;
}

interface Checkout {
  id: string;
  quantity: number;
  notes: string | null;
  checkedOutAt: string;
  asset: Asset;
  checkedOutByUser: { userid: string; firstname: string; lastname: string };
}

export default function ComponentDetailClient({
  componentId,
  remainingQuantity,
  assets,
  checkouts,
  canEdit,
}: {
  componentId: string;
  remainingQuantity: number;
  assets: Asset[];
  checkouts: Checkout[];
  canEdit: boolean;
}) {
  const confirmAction = useConfirm();
  const [showCheckout, setShowCheckout] = useState(false);
  const [checkoutAssetId, setCheckoutAssetId] = useState("");
  const [checkoutQty, setCheckoutQty] = useState("1");
  const [checkoutNotes, setCheckoutNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const router = useRouter();

  const handleCheckout = async () => {
    if (!checkoutAssetId) {
      toast.error("Please select an asset");
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch("/api/components/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          componentId,
          assetId: checkoutAssetId,
          quantity: Number(checkoutQty) || 1,
          notes: checkoutNotes || null,
        }),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err?.error || "Checkout failed");
      }

      toast.success("Component checked out to asset");
      router.refresh();
    } catch (err: any) {
      toast.error("Checkout failed", { description: err.message });
    } finally {
      setSubmitting(false);
    }
  };

  const handleCheckin = async (checkoutId: string) => {
    if (
      !(await confirmAction({
        title: "Return this component?",
        confirmLabel: "Return",
        variant: "default",
      }))
    )
      return;
    try {
      const res = await fetch(`/api/components/checkout/${checkoutId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ notes: "Returned" }),
      });
      if (!res.ok) throw new Error("Check-in failed");
      toast.success("Component returned");
      router.refresh();
    } catch (err) {
      console.error("Check-in failed", err);
      toast.error("Check-in failed");
    }
  };

  return (
    <div className="shadow-border rounded-lg p-4">
      <h2 className="text-muted-foreground mb-3 text-sm font-semibold">
        Actions & Active Checkouts
      </h2>

      {canEdit && remainingQuantity > 0 && (
        <Button
          size="sm"
          className="mb-4 w-full"
          onClick={() => setShowCheckout(!showCheckout)}
        >
          {showCheckout ? "Cancel" : "Checkout to Asset"}
        </Button>
      )}

      {showCheckout && (
        <div className="bg-muted/50 mb-4 space-y-3 rounded-md p-3">
          <div className="space-y-1">
            <Label>Asset</Label>
            <Select value={checkoutAssetId} onValueChange={setCheckoutAssetId}>
              <SelectTrigger>
                <SelectValue placeholder="Select an asset" />
              </SelectTrigger>
              <SelectContent>
                {assets.map((a) => (
                  <SelectItem key={a.assetid} value={a.assetid}>
                    {a.assetname} ({a.assettag})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label>Quantity</Label>
            <Input
              type="number"
              min={1}
              max={remainingQuantity}
              value={checkoutQty}
              onChange={(e) => setCheckoutQty(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <Label>Notes</Label>
            <Input
              value={checkoutNotes}
              onChange={(e) => setCheckoutNotes(e.target.value)}
              placeholder="Optional notes..."
            />
          </div>
          <Button size="sm" onClick={handleCheckout} disabled={submitting}>
            {submitting ? "Checking out..." : "Confirm Checkout"}
          </Button>
        </div>
      )}

      {checkouts.length === 0 ? (
        <p className="text-muted-foreground text-sm">No active checkouts.</p>
      ) : (
        <div className="space-y-2">
          {checkouts.map((c) => (
            <div
              key={c.id}
              className="shadow-border flex items-center justify-between rounded-md p-2 text-sm"
            >
              <div>
                <Link
                  href={`/assets/${c.asset.assetid}`}
                  className="text-primary font-medium hover:underline"
                >
                  {c.asset.assetname}
                </Link>
                <span className="text-muted-foreground ml-2">
                  x{c.quantity}
                </span>
              </div>
              {canEdit && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => handleCheckin(c.id)}
                >
                  Return
                </Button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
