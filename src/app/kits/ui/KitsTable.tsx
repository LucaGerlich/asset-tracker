"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { toast } from "sonner";

interface KitItem {
  id: string;
  entityType: string;
  entityId: string;
  quantity: number;
  isRequired: boolean;
}

interface Kit {
  id: string;
  name: string;
  description?: string | null;
  isActive: boolean;
  items: KitItem[];
  createdAt: string | Date;
}

export default function KitsTable({
  kits,
  canCreate,
  canDelete,
}: {
  kits: Kit[];
  canCreate: boolean;
  canDelete: boolean;
}) {
  const router = useRouter();
  const [deleting, setDeleting] = useState<string | null>(null);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [selectedKit, setSelectedKit] = useState<Kit | null>(null);

  async function handleDelete(id: string) {
    setDeleting(id);
    try {
      const res = await fetch("/api/kits", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      if (!res.ok) throw new Error("Failed to delete");
      toast.success("Kit deleted");
      setIsDeleteModalOpen(false);
      setSelectedKit(null);
      router.refresh();
    } catch (err) {
      console.error("Failed to delete kit", err);
      toast.error("Failed to delete kit");
    } finally {
      setDeleting(null);
    }
  }

  if (kits.length === 0) {
    return (
      <div className="text-muted-foreground py-12 text-center">
        No kits found.{canCreate && " Create your first kit to get started."}
      </div>
    );
  }

  return (
    <div className="shadow-border rounded-md">
      <Table>
        <TableHeader>
          <TableRow className="bg-muted/50">
            <TableHead>Name</TableHead>
            <TableHead>Items</TableHead>
            <TableHead>Status</TableHead>
            <TableHead className="text-right">Actions</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {kits.map((kit) => (
            <TableRow key={kit.id}>
              <TableCell>
                <Link
                  href={`/kits/${kit.id}`}
                  className="font-medium hover:underline"
                >
                  {kit.name}
                </Link>
                {kit.description && (
                  <p className="text-muted-foreground mt-0.5 max-w-xs truncate text-xs">
                    {kit.description}
                  </p>
                )}
              </TableCell>
              <TableCell>{kit.items.length} items</TableCell>
              <TableCell>
                <Badge variant={kit.isActive ? "default" : "secondary"}>
                  {kit.isActive ? "Active" : "Inactive"}
                </Badge>
              </TableCell>
              <TableCell className="space-x-2 text-right">
                <Button variant="ghost" size="sm" asChild>
                  <Link href={`/kits/${kit.id}`}>View</Link>
                </Button>
                {canDelete && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setSelectedKit(kit);
                      setIsDeleteModalOpen(true);
                    }}
                    disabled={deleting === kit.id}
                  >
                    {deleting === kit.id ? "..." : "Delete"}
                  </Button>
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>

      <Dialog open={isDeleteModalOpen} onOpenChange={setIsDeleteModalOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete Kit</DialogTitle>
            <DialogDescription>
              Are you sure you want to delete kit &quot;{selectedKit?.name}
              &quot;? This action cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setIsDeleteModalOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => selectedKit && handleDelete(selectedKit.id)}
              disabled={deleting === selectedKit?.id}
            >
              {deleting === selectedKit?.id ? "Deleting..." : "Delete"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
