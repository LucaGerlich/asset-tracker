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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

interface KitCheckoutButtonProps {
  kitId: string;
  kitName: string;
  /** The people the kit can be checked out to. */
  users: { userid: string; firstname: string; lastname: string }[];
}

export default function KitCheckoutButton({
  kitId,
  kitName,
  users,
}: KitCheckoutButtonProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [userId, setUserId] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const openChange = (next: boolean) => {
    setOpen(next);
    setUserId("");
    setNotes("");
    setError("");
  };

  const handleCheckout = async () => {
    setSubmitting(true);
    setError("");
    try {
      const res = await fetch(`/api/kits/${kitId}/checkout`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId, notes: notes.trim() || undefined }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        // Stays in the dialog: the list of what is missing can be long.
        setError(data.error || "Failed to check out the kit");
        return;
      }
      toast.success("Kit checked out", { description: kitName });
      openChange(false);
      router.refresh();
    } catch (err) {
      console.error("Failed to connect to the server", err);
      setError("Failed to connect to the server");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <Button onClick={() => openChange(true)}>Check out</Button>
      <Dialog open={open} onOpenChange={openChange}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Check out kit</DialogTitle>
            <DialogDescription>
              Everything in &quot;{kitName}&quot; is handed out, or nothing when
              something is missing.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-4 py-2">
            <div className="flex flex-col gap-2">
              <Label htmlFor="kit-checkout-user">Person</Label>
              <Select value={userId} onValueChange={setUserId}>
                <SelectTrigger id="kit-checkout-user">
                  <SelectValue placeholder="Select a person" />
                </SelectTrigger>
                <SelectContent>
                  {users.map((u) => (
                    <SelectItem key={u.userid} value={u.userid}>
                      {u.firstname} {u.lastname}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="kit-checkout-notes">Notes (optional)</Label>
              <Input
                id="kit-checkout-notes"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>
            {error && (
              <p role="alert" className="text-destructive text-sm">
                {error}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => openChange(false)}
              disabled={submitting}
            >
              Cancel
            </Button>
            <Button onClick={handleCheckout} disabled={submitting || !userId}>
              {submitting ? "Checking out..." : "Check out kit"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
