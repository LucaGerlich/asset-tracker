"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { HoldingsWarning } from "@/components/HoldingsWarning";
import type { Holding } from "@/lib/user-holdings";

export default function RemovePersonalDataButton({
  userId,
  name,
}: {
  userId: string;
  name: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  // Filled when the server asks for a confirmation.
  const [holdings, setHoldings] = useState<Holding[]>([]);

  const remove = async () => {
    setBusy(true);
    try {
      const res = await fetch(
        `/api/admin/gdpr/anonymize/${encodeURIComponent(userId)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ confirmHoldings: holdings.length > 0 }),
        },
      );
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        if (res.status === 409 && err.holdings) {
          setHoldings(err.holdings);
          return;
        }
        throw new Error(err?.error || "Failed to remove personal data");
      }
      const { notice } = await res.json();
      toast.success("Personal data removed", { description: notice });
      setOpen(false);
      router.push("/user");
      router.refresh();
    } catch (e) {
      toast.error("Could not remove personal data", {
        description: (e as Error).message,
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Button
        type="button"
        variant="destructive"
        size="sm"
        onClick={() => setOpen(true)}
      >
        Remove personal data
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) setHoldings([]);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Remove personal data</DialogTitle>
            <DialogDescription>
              {name || "This user"} will lose the name, email and username, be
              signed out everywhere and can no longer sign in. This cannot be
              undone. To block access only for a while, set the user to inactive
              instead. If another person here has the same name, or a longer one
              that contains it, only the email address is removed from free
              text, except in entries linked to this account.
            </DialogDescription>
          </DialogHeader>
          <HoldingsWarning holdings={holdings} />
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setOpen(false);
                setHoldings([]);
              }}
              disabled={busy}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={remove}
              disabled={busy}
            >
              {busy
                ? "Removing..."
                : holdings.length > 0
                  ? "Remove anyway"
                  : "Remove personal data"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
