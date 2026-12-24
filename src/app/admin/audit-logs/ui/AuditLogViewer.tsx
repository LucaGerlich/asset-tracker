"use client";

import { Skeleton } from "@/components/ui/skeleton";
import React, { useState, useEffect, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { toast } from "sonner";
import {
  changeSides,
  recordedChanges,
  changesByField,
} from "@/lib/audit-change";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  ChevronDown,
  ChevronRight,
  ChevronLeft,
  ChevronsLeft,
  ChevronsRight,
  Download,
  FileSpreadsheet,
  Loader2,
  Search,
  Undo2,
  X,
} from "lucide-react";

interface AuditLogUser {
  userid: string;
  firstname: string;
  lastname: string;
}

interface AuditLogEntry {
  id: string;
  userId: string | null;
  action: string;
  entity: string;
  entityId: string | null;
  details: string | null;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: string;
  user: AuditLogUser | null;
}

interface PaginatedResponse {
  data: AuditLogEntry[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

const ACTION_OPTIONS = [
  "CREATE",
  "UPDATE",
  "DELETE",
  "LOGIN",
  "LOGOUT",
  "LOGIN_FAILED",
  "PASSWORD_CHANGE",
  "ASSIGN",
  "UNASSIGN",
  "REQUEST",
  "APPROVE",
  "REJECT",
] as const;

// Keep in sync with AUDIT_ENTITIES in src/lib/audit-log.ts (this is a client
// component, so we can't import the server-side lib directly).
const ENTITY_OPTIONS = [
  "user",
  "asset",
  "accessory",
  "license",
  "manufacturer",
  "supplier",
  "location",
  "consumable",
  "component",
  "component_category",
  "asset_category",
  "accessory_category",
  "consumable_category",
  "licence_category",
  "model",
  "status_type",
  "licence_seat",
  "eula_template",
  "kit",
  "audit_campaign",
  "report_schedule",
  "intune_sync",
  "ticket",
  "maintenance",
] as const;

const PAGE_SIZE_OPTIONS = [10, 25, 50, 100];

const ACTION_COLORS: Record<string, string> = {
  CREATE: "bg-secondary text-secondary-foreground dot-green",
  UPDATE: "bg-secondary text-secondary-foreground dot-blue",
  DELETE: "bg-secondary text-secondary-foreground dot-red",
  LOGIN: "bg-secondary text-secondary-foreground dot-purple",
  LOGOUT: "bg-secondary text-secondary-foreground dot-gray",
  LOGIN_FAILED: "bg-secondary text-secondary-foreground dot-amber",
  PASSWORD_CHANGE: "bg-secondary text-secondary-foreground dot-amber",
  ASSIGN: "bg-secondary text-secondary-foreground dot-blue",
  UNASSIGN: "bg-secondary text-secondary-foreground dot-red",
  REQUEST: "bg-secondary text-secondary-foreground dot-blue",
  APPROVE: "bg-secondary text-secondary-foreground dot-green",
  REJECT: "bg-secondary text-secondary-foreground dot-red",
  REVERT: "bg-secondary text-secondary-foreground dot-amber",
};

function formatDate(dateString: string): string {
  return new Date(dateString).toLocaleString();
}

function parseDetails(details: string | null): Record<string, unknown> | null {
  if (!details) return null;
  try {
    return JSON.parse(details);
  } catch {
    return null;
  }
}

function formatEntityLabel(entity: string): string {
  return entity
    .split("_")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

function DetailPanel({
  log,
  undoable,
  onRevert,
}: {
  log: AuditLogEntry;
  undoable: string[];
  onRevert: (log: AuditLogEntry) => void;
}) {
  const parsed = parseDetails(log.details);

  if (!parsed) {
    return (
      <div className="text-muted-foreground px-6 py-4 text-sm">
        No additional details
      </div>
    );
  }

  const changes = changesByField(parsed.changes);
  const otherDetails = { ...parsed };
  // A list of changed field names stays with the other details.
  if (changes) delete otherDetails.changes;
  delete otherDetails.before;
  delete otherDetails.after;
  delete otherDetails.statusIds;
  delete otherDetails.customFields;

  const canRevert =
    log.action === "UPDATE" &&
    undoable.includes(log.entity) &&
    recordedChanges(parsed).length > 0;

  return (
    <div className="space-y-4 px-6 py-4">
      {canRevert && (
        <div className="flex justify-end">
          <Button
            variant="outline"
            size="sm"
            onClick={(e) => {
              e.stopPropagation();
              onRevert(log);
            }}
          >
            <Undo2 className="mr-2 h-4 w-4" />
            Revert
          </Button>
        </div>
      )}

      {changes && Object.keys(changes).length > 0 && (
        <div>
          <h4 className="mb-2 text-sm font-semibold">Changes</h4>
          <div className="shadow-border rounded-md">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-[200px]">Field</TableHead>
                  <TableHead>From</TableHead>
                  <TableHead>To</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {Object.entries(changes).map(([field, change]) => {
                  const { from, to } = changeSides(change);
                  return (
                    <TableRow key={field}>
                      <TableCell className="font-mono text-sm">
                        {field}
                      </TableCell>
                      <TableCell className="text-muted-foreground text-sm line-through">
                        <pre className="break-all whitespace-pre-wrap">
                          {from === null
                            ? "null"
                            : typeof from === "object"
                              ? JSON.stringify(from, null, 2)
                              : String(from)}
                        </pre>
                      </TableCell>
                      <TableCell className="text-foreground text-sm">
                        <pre className="break-all whitespace-pre-wrap">
                          {to === null
                            ? "null"
                            : typeof to === "object"
                              ? JSON.stringify(to, null, 2)
                              : String(to)}
                        </pre>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        </div>
      )}

      {Object.keys(otherDetails).length > 0 && (
        <div>
          <h4 className="mb-2 text-sm font-semibold">Details</h4>
          <pre className="bg-muted overflow-x-auto rounded-md p-3 text-sm break-all whitespace-pre-wrap">
            {JSON.stringify(otherDetails, null, 2)}
          </pre>
        </div>
      )}
    </div>
  );
}

export default function AuditLogViewer({
  canExport,
  undoable,
}: {
  canExport: boolean;
  /** Entities whose updates this person may undo. */
  undoable: string[];
}) {
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [exporting, setExporting] = useState(false);

  // Filters
  const [search, setSearch] = useState("");
  const [actionFilter, setActionFilter] = useState("");
  const [entityFilter, setEntityFilter] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

  // Expandable rows
  const [expandedRows, setExpandedRows] = useState<Set<string>>(new Set());

  // Revert confirmation
  const [revertTarget, setRevertTarget] = useState<AuditLogEntry | null>(null);
  const [reverting, setReverting] = useState(false);

  const toggleRow = (id: string) => {
    setExpandedRows((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const handleRevert = async () => {
    if (!revertTarget) return;
    setReverting(true);
    try {
      const res = await fetch(
        `/api/admin/audit-logs/${revertTarget.id}/revert`,
        { method: "POST" },
      );
      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}));
        throw new Error(errorData.error || "Failed to revert change");
      }
      const { message } = await res.json();
      toast.success(message);
      setRevertTarget(null);
      fetchLogs();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to revert change",
      );
    } finally {
      setReverting(false);
    }
  };

  /** The filters on screen, for the list and the export. */
  const filterParams = useCallback(() => {
    const params = new URLSearchParams();
    if (search) params.set("search", search);
    if (actionFilter) params.set("action", actionFilter);
    if (entityFilter) params.set("entity", entityFilter);
    if (dateFrom) params.set("dateFrom", dateFrom);
    if (dateTo) params.set("dateTo", dateTo);
    return params;
  }, [search, actionFilter, entityFilter, dateFrom, dateTo]);

  const exportLogs = async (format: "csv" | "xlsx") => {
    setExporting(true);
    try {
      const params = filterParams();
      params.set("format", format);
      const res = await fetch(`/api/admin/audit-logs/export?${params}`);
      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}));
        throw new Error(errorData.error || "Failed to export audit logs");
      }
      const url = URL.createObjectURL(await res.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = `audit-logs-${new Date().toISOString().split("T")[0]}.${format}`;
      link.click();
      URL.revokeObjectURL(url);
      if (res.headers.get("x-export-truncated")) {
        toast.warning(
          `The export holds the newest ${res.headers.get("x-export-limit")} of ${res.headers.get("x-export-total")} entries. Narrow the filters to export the rest.`,
          { duration: 10000 },
        );
      }
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to export audit logs",
      );
    } finally {
      setExporting(false);
    }
  };

  const fetchLogs = useCallback(async () => {
    setLoading(true);
    try {
      const params = filterParams();
      params.set("page", String(page));
      params.set("pageSize", String(pageSize));
      params.set("sortBy", "createdAt");
      params.set("sortOrder", "desc");

      const res = await fetch(`/api/admin/audit-logs?${params.toString()}`);
      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}));
        throw new Error(errorData.error || "Failed to fetch audit logs");
      }

      const data: PaginatedResponse = await res.json();
      setLogs(data.data);
      setTotalPages(data.totalPages);
      setTotal(data.total);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to fetch audit logs",
      );
    } finally {
      setLoading(false);
    }
  }, [page, pageSize, filterParams]);

  useEffect(() => {
    fetchLogs();
  }, [fetchLogs]);

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    setPage(1);
    fetchLogs();
  };

  const clearFilters = () => {
    setSearch("");
    setActionFilter("");
    setEntityFilter("");
    setDateFrom("");
    setDateTo("");
    setPage(1);
  };

  const hasActiveFilters =
    search || actionFilter || entityFilter || dateFrom || dateTo;

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between">
          <CardTitle>Audit Logs</CardTitle>
          {canExport && (
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => exportLogs("csv")}
                disabled={exporting || total === 0}
              >
                <Download className="mr-2 h-4 w-4" />
                Export CSV
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => exportLogs("xlsx")}
                disabled={exporting || total === 0}
              >
                <FileSpreadsheet className="mr-2 h-4 w-4" />
                Export Excel
              </Button>
            </div>
          )}
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* Filters */}
        <form onSubmit={handleSearch} className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {/* Search */}
            <div className="relative">
              <Search className="text-muted-foreground absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2" />
              <Input
                placeholder="Search..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-9"
              />
            </div>

            {/* Action filter */}
            <Select
              value={actionFilter}
              onValueChange={(val) => {
                setActionFilter(val === "all" ? "" : val);
                setPage(1);
              }}
            >
              <SelectTrigger>
                <SelectValue placeholder="All Actions" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Actions</SelectItem>
                {ACTION_OPTIONS.map((action) => (
                  <SelectItem key={action} value={action}>
                    {action.replace(/_/g, " ")}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            {/* Entity filter */}
            <Select
              value={entityFilter}
              onValueChange={(val) => {
                setEntityFilter(val === "all" ? "" : val);
                setPage(1);
              }}
            >
              <SelectTrigger>
                <SelectValue placeholder="All Entities" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Entities</SelectItem>
                {ENTITY_OPTIONS.map((entity) => (
                  <SelectItem key={entity} value={entity}>
                    {formatEntityLabel(entity)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            {/* Date From */}
            <Input
              type="date"
              placeholder="From date"
              value={dateFrom}
              onChange={(e) => {
                setDateFrom(e.target.value);
                setPage(1);
              }}
            />

            {/* Date To */}
            <Input
              type="date"
              placeholder="To date"
              value={dateTo}
              onChange={(e) => {
                setDateTo(e.target.value);
                setPage(1);
              }}
            />
          </div>

          <div className="flex items-center gap-2">
            <Button type="submit" size="sm">
              <Search className="mr-2 h-4 w-4" />
              Search
            </Button>
            {hasActiveFilters && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={clearFilters}
              >
                <X className="mr-2 h-4 w-4" />
                Clear Filters
              </Button>
            )}
            <span className="text-muted-foreground ml-auto text-sm">
              {total} {total === 1 ? "result" : "results"}
            </span>
          </div>
        </form>

        {/* Table */}
        <div className="shadow-border rounded-md">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-[40px]" />
                <TableHead>Date</TableHead>
                <TableHead>User</TableHead>
                <TableHead>Action</TableHead>
                <TableHead>Entity</TableHead>
                <TableHead>Entity ID</TableHead>
                <TableHead>IP Address</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <>
                  <TableRow className="sr-only">
                    <TableCell colSpan={7} aria-busy="true">
                      Loading
                    </TableCell>
                  </TableRow>
                  {Array.from({ length: 8 }, (_, row) => (
                    <TableRow key={row} aria-hidden="true">
                      {Array.from({ length: 7 }, (_, column) => (
                        <TableCell key={column}>
                          <Skeleton className="h-4 w-full max-w-32" />
                        </TableCell>
                      ))}
                    </TableRow>
                  ))}
                </>
              ) : logs.length === 0 ? (
                <TableRow>
                  <TableCell
                    colSpan={7}
                    className="text-muted-foreground py-8 text-center"
                  >
                    No audit logs found
                  </TableCell>
                </TableRow>
              ) : (
                logs.map((log) => (
                  <React.Fragment key={log.id}>
                    <TableRow
                      className="hover:bg-muted/50 cursor-pointer"
                      onClick={() => toggleRow(log.id)}
                    >
                      <TableCell>
                        {expandedRows.has(log.id) ? (
                          <ChevronDown className="h-4 w-4" />
                        ) : (
                          <ChevronRight className="h-4 w-4" />
                        )}
                      </TableCell>
                      <TableCell className="text-sm whitespace-nowrap">
                        {formatDate(log.createdAt)}
                      </TableCell>
                      <TableCell className="text-sm">
                        {log.user
                          ? `${log.user.firstname} ${log.user.lastname}`
                          : "System"}
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant="secondary"
                          className={ACTION_COLORS[log.action] || ""}
                        >
                          {log.action.replace(/_/g, " ")}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-sm">
                        {formatEntityLabel(log.entity)}
                      </TableCell>
                      <TableCell className="font-mono text-sm">
                        {log.entityId
                          ? log.entityId.length > 12
                            ? `${log.entityId.slice(0, 12)}...`
                            : log.entityId
                          : "-"}
                      </TableCell>
                      <TableCell className="text-muted-foreground text-sm">
                        {log.ipAddress || "-"}
                      </TableCell>
                    </TableRow>

                    {expandedRows.has(log.id) && (
                      <TableRow>
                        <TableCell colSpan={7} className="bg-muted/30 p-0">
                          <DetailPanel
                            log={log}
                            undoable={undoable}
                            onRevert={setRevertTarget}
                          />
                        </TableCell>
                      </TableRow>
                    )}
                  </React.Fragment>
                ))
              )}
            </TableBody>
          </Table>
        </div>

        {/* Pagination */}
        {totalPages > 0 && (
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="text-muted-foreground text-sm">
                Rows per page:
              </span>
              <Select
                value={String(pageSize)}
                onValueChange={(val) => {
                  setPageSize(Number(val));
                  setPage(1);
                }}
              >
                <SelectTrigger className="w-[70px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PAGE_SIZE_OPTIONS.map((size) => (
                    <SelectItem key={size} value={String(size)}>
                      {size}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-muted-foreground text-sm">
                Page {page} of {totalPages}
              </span>
              <div className="flex items-center gap-1">
                <Button
                  aria-label="First page"
                  variant="outline"
                  size="icon"
                  className="h-8 w-8"
                  onClick={() => setPage(1)}
                  disabled={page <= 1}
                >
                  <ChevronsLeft className="h-4 w-4" />
                </Button>
                <Button
                  aria-label="Previous"
                  variant="outline"
                  size="icon"
                  className="h-8 w-8"
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  disabled={page <= 1}
                >
                  <ChevronLeft className="h-4 w-4" />
                </Button>
                <Button
                  aria-label="Next"
                  variant="outline"
                  size="icon"
                  className="h-8 w-8"
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  disabled={page >= totalPages}
                >
                  <ChevronRight className="h-4 w-4" />
                </Button>
                <Button
                  aria-label="Last page"
                  variant="outline"
                  size="icon"
                  className="h-8 w-8"
                  onClick={() => setPage(totalPages)}
                  disabled={page >= totalPages}
                >
                  <ChevronsRight className="h-4 w-4" />
                </Button>
              </div>
            </div>
          </div>
        )}
      </CardContent>

      {/* Revert Confirmation Dialog */}
      <Dialog
        open={revertTarget !== null}
        onOpenChange={(open) => {
          if (!open) setRevertTarget(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Confirm Revert</DialogTitle>
            <DialogDescription>
              {revertTarget
                ? `Set the fields of this ${formatEntityLabel(revertTarget.entity).toLowerCase()} change back to their earlier values?`
                : ""}
            </DialogDescription>
          </DialogHeader>
          <p className="text-muted-foreground text-sm">
            Only the fields listed in this entry are changed, and nothing is
            written if one of them was changed again since. The undo gets its
            own audit entry.
          </p>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setRevertTarget(null)}
              disabled={reverting}
            >
              Cancel
            </Button>
            <Button onClick={handleRevert} disabled={reverting}>
              {reverting ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Reverting...
                </>
              ) : (
                <>
                  <Undo2 className="mr-2 h-4 w-4" />
                  Revert
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
