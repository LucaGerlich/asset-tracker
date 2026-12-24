"use client";

import { usePermissions } from "@/hooks/usePermissions";
import { ListSkeleton } from "@/components/skeletons/ListSkeleton";
import { useState, useEffect, useCallback } from "react";
import { useSearchParams } from "next/navigation";
import { useSession } from "@/lib/auth-client";
import { todayInputValue } from "@/lib/calendar-days";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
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
import { Calendar, Plus, Loader2, Check, X } from "lucide-react";

interface Reservation {
  id: string;
  assetId: string;
  userId: string;
  startDate: string;
  endDate: string;
  status: string;
  notes: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  createdAt: string;
  updatedAt: string;
  asset: {
    assetid: string;
    assetname: string;
    assettag: string;
  };
  user: {
    userid: string;
    firstname: string;
    lastname: string;
  };
}

interface AssetReservationsProps {
  assetId: string;
  assetName: string;
  /** The viewer holds reservation:approve. */
  canApprove: boolean;
  /** The viewer holds reservation:create. */
  canReserve: boolean;
}

function statusBadgeClass(status: string): string {
  switch (status) {
    case "pending":
      return "bg-secondary text-secondary-foreground dot-amber";
    case "approved":
      return "bg-secondary text-secondary-foreground dot-green";
    case "rejected":
      return "bg-secondary text-secondary-foreground dot-red";
    case "cancelled":
      return "bg-secondary text-secondary-foreground dot-gray";
    default:
      return "";
  }
}

function formatDate(dateString: string): string {
  return new Date(dateString).toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    // A stored day must not shift with the reader's time zone.
    timeZone: "UTC",
  });
}

export default function AssetReservations({
  assetId,
  assetName,
  canApprove,
  canReserve,
}: AssetReservationsProps) {
  const { canRequest, mayDecide } = usePermissions();
  const mayRequest = canReserve && canRequest();
  const { data: session } = useSession();
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [loading, setLoading] = useState(true);
  const searchParams = useSearchParams();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Auto-open reservation dialog when ?action=request
  useEffect(() => {
    if (mayRequest && searchParams.get("action") === "request") {
      setDialogOpen(true);
    }
  }, [mayRequest, searchParams]);

  // Form state
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [notes, setNotes] = useState("");

  const fetchReservations = useCallback(async () => {
    try {
      setLoading(true);
      const res = await fetch(
        `/api/asset/reservations?assetId=${encodeURIComponent(assetId)}`,
      );
      if (!res.ok) {
        throw new Error("Failed to fetch reservations");
      }
      const data = await res.json();
      setReservations(data);
    } catch (error) {
      console.error("Error fetching reservations:", error);
      toast.error("Failed to load reservations");
    } finally {
      setLoading(false);
    }
  }, [assetId]);

  useEffect(() => {
    fetchReservations();
  }, [fetchReservations]);

  const handleCreateReservation = async () => {
    if (!startDate || !endDate) {
      toast.error("Please select both start and end dates");
      return;
    }

    if (new Date(startDate) > new Date(endDate)) {
      toast.error("End date must not be before start date");
      return;
    }

    try {
      setSubmitting(true);
      const res = await fetch("/api/asset/reservations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          assetId,
          startDate,
          endDate,
          notes: notes || undefined,
        }),
      });

      if (res.status === 409) {
        toast.error(
          "This asset already has a reservation for the selected dates",
        );
        return;
      }

      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || "Failed to create reservation");
      }

      toast.success("Reservation request submitted");
      setDialogOpen(false);
      resetForm();
      fetchReservations();
    } catch (error) {
      console.error("Error creating reservation:", error);
      toast.error(
        error instanceof Error ? error.message : "Failed to create reservation",
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleUpdateStatus = async (
    reservationId: string,
    newStatus: string,
  ) => {
    try {
      const res = await fetch("/api/asset/reservations", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: reservationId, status: newStatus }),
      });

      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || "Failed to update reservation");
      }

      const statusMessages: Record<string, string> = {
        approved: "Reservation approved",
        rejected: "Reservation rejected",
        cancelled: "Reservation cancelled",
      };
      toast.success(statusMessages[newStatus] || "Reservation updated");
      fetchReservations();
    } catch (error) {
      console.error("Error updating reservation:", error);
      toast.error(
        error instanceof Error ? error.message : "Failed to update reservation",
      );
    }
  };

  const resetForm = () => {
    setStartDate("");
    setEndDate("");
    setNotes("");
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="flex items-center gap-2 text-lg font-semibold">
          <Calendar className="h-5 w-5" />
          Reservations
        </h3>
        {mayRequest && (
          <Button size="sm" onClick={() => setDialogOpen(true)}>
            <Plus className="mr-1 h-4 w-4" />
            Request Reservation
          </Button>
        )}
      </div>

      {/* Reservations Table */}
      {loading ? (
        <ListSkeleton rows={3} card={false} />
      ) : reservations.length === 0 ? (
        <div className="text-muted-foreground py-8 text-center">
          No reservations found for this asset.
        </div>
      ) : (
        <div className="shadow-border rounded-md">
          <Table>
            <TableHeader>
              <TableRow className="bg-muted/50">
                <TableHead>User</TableHead>
                <TableHead>Start Date</TableHead>
                <TableHead>End Date</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Notes</TableHead>
                <TableHead>Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {reservations.map((reservation) => {
                const isOwner = reservation.userId === session?.user?.id;

                return (
                  <TableRow key={reservation.id}>
                    <TableCell>
                      {reservation.user.firstname} {reservation.user.lastname}
                    </TableCell>
                    <TableCell>{formatDate(reservation.startDate)}</TableCell>
                    <TableCell>{formatDate(reservation.endDate)}</TableCell>
                    <TableCell>
                      <Badge
                        variant="outline"
                        className={statusBadgeClass(reservation.status)}
                      >
                        {reservation.status.charAt(0).toUpperCase() +
                          reservation.status.slice(1)}
                      </Badge>
                    </TableCell>
                    <TableCell className="max-w-[200px] truncate">
                      {reservation.notes || "-"}
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-1">
                        {/* Approver: approve/reject pending reservations */}
                        {canApprove &&
                          mayDecide(reservation.userId) &&
                          reservation.status === "pending" && (
                            <>
                              <Button
                                variant="ghost"
                                size="sm"
                                className="h-7 px-2"
                                onClick={() =>
                                  handleUpdateStatus(reservation.id, "approved")
                                }
                                title="Approve"
                              >
                                <Check className="h-4 w-4" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                className="h-7 px-2"
                                onClick={() =>
                                  handleUpdateStatus(reservation.id, "rejected")
                                }
                                title="Reject"
                              >
                                <X className="h-4 w-4" />
                              </Button>
                            </>
                          )}
                        {/* Owner or approver: cancel pending/approved reservations */}
                        {(isOwner || canApprove) &&
                          (reservation.status === "pending" ||
                            reservation.status === "approved") && (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-7 px-2"
                              onClick={() =>
                                handleUpdateStatus(reservation.id, "cancelled")
                              }
                              title="Cancel"
                            >
                              Cancel
                            </Button>
                          )}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}

      {/* Create Reservation Dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Request Reservation</DialogTitle>
            <DialogDescription>
              Request a reservation for {assetName}. An admin will review your
              request.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <Label htmlFor="startDate">Start Date</Label>
              <Input
                id="startDate"
                type="date"
                min={todayInputValue()}
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="endDate">End Date</Label>
              <Input
                id="endDate"
                type="date"
                min={startDate || todayInputValue()}
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="notes">Notes (optional)</Label>
              <Textarea
                id="notes"
                placeholder="Add any notes about this reservation..."
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                rows={3}
              />
            </div>
          </div>

          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setDialogOpen(false);
                resetForm();
              }}
              disabled={submitting}
            >
              Cancel
            </Button>
            <Button onClick={handleCreateReservation} disabled={submitting}>
              {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Submit Request
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
