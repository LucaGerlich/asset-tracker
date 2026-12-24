"use client";

import { ListSkeleton } from "@/components/skeletons/ListSkeleton";
import { useEffect, useState, useCallback, useMemo } from "react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { PackageOpen, XCircle } from "lucide-react";
import { toast } from "sonner";
import ReturnItemButton from "@/components/ReturnItemButton";
import { StatusBadge } from "@/components/StatusBadge";
import {
  canRequestReturn,
  requestDisplayStatus,
} from "@/lib/return-eligibility";
import {
  canCancel,
  cancelCall,
  toMyRequestRows,
  type MyRequestRow,
} from "@/lib/my-requests";

function entityTypeBadgeClass(entityType: string): string {
  switch (entityType) {
    case "asset":
      return "bg-secondary text-secondary-foreground dot-blue";
    case "accessory":
      return "bg-secondary text-secondary-foreground dot-purple";
    case "consumable":
      return "bg-secondary text-secondary-foreground dot-amber";
    case "licence":
      return "bg-secondary text-secondary-foreground dot-teal";
    default:
      return "bg-secondary text-secondary-foreground dot-gray";
  }
}

const ITEMS_PER_PAGE = 20;

function getEntityUrl(entityType: string, entityId?: string): string {
  if (!entityId) return "#";
  switch (entityType) {
    case "asset":
      return `/assets/${entityId}`;
    case "accessory":
      return `/accessories/${entityId}`;
    case "consumable":
      return `/consumables/${entityId}`;
    case "licence":
      return `/licences/${entityId}`;
    default:
      return "#";
  }
}

export default function MyItemRequestsClient() {
  const [requests, setRequests] = useState<MyRequestRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);

  const pages = Math.max(1, Math.ceil(requests.length / ITEMS_PER_PAGE));
  const paginatedRequests = useMemo(() => {
    const start = (page - 1) * ITEMS_PER_PAGE;
    return requests.slice(start, start + ITEMS_PER_PAGE);
  }, [requests, page]);

  const fetchRequests = useCallback(async () => {
    try {
      // Both lists show the viewer's own rows, also for approvers
      const [itemRes, reservationRes] = await Promise.all([
        fetch("/api/requests?mine=true"),
        fetch("/api/asset/reservations?mine=true"),
      ]);
      const items = itemRes.ok ? await itemRes.json() : [];
      const reservations = reservationRes.ok ? await reservationRes.json() : [];
      setRequests(
        toMyRequestRows(
          Array.isArray(items) ? items : [],
          Array.isArray(reservations) ? reservations : [],
        ),
      );
    } catch {
      setRequests([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchRequests();
  }, [fetchRequests]);

  const handleCancel = async (row: MyRequestRow) => {
    const { url, body } = cancelCall(row);
    try {
      const res = await fetch(url, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const data = await res.json();
        toast.error(data.error || "Failed to cancel request");
        return;
      }
      toast.success("Request cancelled");
      fetchRequests();
    } catch (err) {
      console.error("Failed to cancel request", err);
      toast.error("Failed to cancel request");
    }
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <h2 className="flex items-center gap-2 text-xl font-semibold">
          <PackageOpen className="h-5 w-5" />
          My Item Requests
        </h2>
        <ListSkeleton rows={3} />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div>
        <h2 className="flex items-center gap-2 text-xl font-semibold">
          <PackageOpen className="h-5 w-5" />
          My Item Requests
        </h2>
        <p className="text-muted-foreground mt-1 text-sm">
          Track your item checkout requests
        </p>
      </div>

      {requests.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-12 text-center">
          <PackageOpen className="text-muted-foreground mb-4 h-12 w-12" />
          <h3 className="text-lg font-medium">No item requests</h3>
          <p className="text-muted-foreground mt-1 text-sm">
            You haven&apos;t submitted any item requests yet
          </p>
        </div>
      ) : (
        <div className="shadow-border rounded-md">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Type</TableHead>
                <TableHead>Item</TableHead>
                <TableHead>Qty</TableHead>
                <TableHead>Notes</TableHead>
                <TableHead>Requested</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {paginatedRequests.map((r) => (
                <TableRow key={r.id}>
                  <TableCell>
                    <Badge
                      className={`capitalize ${entityTypeBadgeClass(r.entityType)}`}
                    >
                      {r.entityType}
                    </Badge>
                  </TableCell>
                  <TableCell className="font-medium">
                    <Link
                      href={getEntityUrl(r.entityType, r.entityId)}
                      className="text-primary hover:underline"
                    >
                      {r.entityName}
                    </Link>
                  </TableCell>
                  <TableCell>{r.quantity > 1 ? r.quantity : "-"}</TableCell>
                  <TableCell className="max-w-[200px] truncate">
                    {r.notes || "-"}
                  </TableCell>
                  <TableCell>
                    {new Date(r.createdAt).toLocaleDateString()}
                  </TableCell>
                  <TableCell>
                    <StatusBadge
                      status={
                        r.source === "request"
                          ? requestDisplayStatus(r)
                          : r.status
                      }
                    />
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center gap-2">
                      {canCancel(r) && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => handleCancel(r)}
                        >
                          <XCircle className="mr-1 h-4 w-4" />
                          Cancel
                        </Button>
                      )}
                      {canRequestReturn(r) && r.entityId && (
                        <ReturnItemButton
                          entityId={r.entityId}
                          entityName={r.entityName}
                          entityType={r.entityType}
                          onReturned={fetchRequests}
                        />
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {requests.length > 0 && (
        <div className="flex items-center justify-between pt-4">
          <span className="text-muted-foreground text-sm">
            {requests.length} request
            {requests.length !== 1 ? "s" : ""}
          </span>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPage(Math.max(1, page - 1))}
              disabled={page === 1}
            >
              Previous
            </Button>
            <span className="text-sm">
              Page {page} of {pages}
            </span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPage(Math.min(pages, page + 1))}
              disabled={page === pages}
            >
              Next
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
