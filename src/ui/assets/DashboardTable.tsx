"use client";
import { assignableUsers } from "@/lib/user-status";
import { usePermissions } from "@/hooks/usePermissions";
import { useEffect, useState, useCallback, useMemo, useRef } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useUrlState } from "@/hooks/useUrlState";
import { usePersistentState } from "@/hooks/usePersistentState";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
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
import Link from "next/link";
import {
  AssignIcon,
  PlusIcon,
  EditIcon,
  SearchIcon,
  EyeIcon,
  DeleteIcon,
  QrCode,
  Label,
  Info,
  Status,
  MoreVertical,
  ChevronDownIcon,
  CalendarPlusIcon,
} from "../Icons";
import { capitalize } from "../../utils/utils";
import { QRCodeCanvas } from "qrcode.react";
import { toast } from "sonner";
import SavedFilters from "@/components/SavedFilters";
import PrintLabelDialog from "@/components/PrintLabelDialog";
import RequestItemDialog from "@/components/RequestItemDialog";
import { Undo2 as Undo2Icon } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import {
  filterAssets,
  hasActiveFilters,
  resolveStatusIds,
  type AssetFilters,
  type AssignmentFilter,
} from "@/ui/assets/assetFilters";
import { sortAssets } from "@/ui/assets/sortAssets";

interface AssetUser {
  userid: string;
  firstname: string;
  lastname: string;
  isActive?: boolean | null;
}

const statusColorMap = {
  Active: "default",
  Available: "default",
  Pending: "secondary",
  "Lost/Stolen": "destructive",
  "Out for Repair": "secondary",
  Archived: "secondary",
};

const INITIAL_VISIBLE_COLUMNS = [
  "assetname",
  "assettag",
  "serialnumber",
  "manufacturerid",
  "belongsto",
  "modelid",
  "statustypeid",
  "assetcategorytypeid",
  "actions",
  "locationid",
];

export default function App({
  data,
  locations,
  status,
  user,
  manufacturers,
  models,
  categories,
  columns,
  selectOptions,
  userAssets,
  isAdmin = true,
  canCreate = false,
  canEdit = false,
  canDelete = false,
  canPrintLabels = false,
  currentUserId = null,
}) {
  const mayRequest = usePermissions().canRequest();
  // -- URL-synced state for shareable filter / pagination URLs --
  const [urlState, setUrlState] = useUrlState({
    search: "",
    page: "1",
    pageSize: selectOptions[0].value,
    status: "",
    category: "",
    location: "",
    manufacturer: "",
    model: "",
    assigned: "all",
  });

  // -- Client-only sort state (not persisted in URL) --
  const [sortDescriptor, setSortDescriptor] = useState({
    column: "assettag",
    direction: "ascending",
  });

  // Derived values from URL state
  const filterValue = urlState.search;
  const showAll = urlState.pageSize === "all";
  const page = showAll ? 1 : Number(urlState.page) || 1;
  const rowsPerPage = showAll
    ? Infinity
    : Number(urlState.pageSize) || Number(selectOptions[0].value);
  // Empty means every status. Values are status ids; older bookmarks and
  // saved views used name fragments, which resolveStatusIds maps.
  const statusFilter = useMemo<Set<string>>(
    () =>
      new Set(
        urlState.status
          ? resolveStatusIds(urlState.status.split(","), status)
          : [],
      ),
    [urlState.status, status],
  );
  const filters = useMemo<AssetFilters>(
    () => ({
      search: urlState.search,
      statusIds: Array.from(statusFilter),
      categoryId: urlState.category,
      locationId: urlState.location,
      manufacturerId: urlState.manufacturer,
      modelId: urlState.model,
      assignment: (["assigned", "unassigned"].includes(urlState.assigned)
        ? urlState.assigned
        : "all") as AssignmentFilter,
    }),
    [urlState, statusFilter],
  );
  const setFilter = useCallback(
    (
      key: "category" | "location" | "manufacturer" | "model" | "assigned",
      value: string,
    ) =>
      setUrlState(
        key === "manufacturer"
          ? { manufacturer: value, model: "", page: "1" }
          : { [key]: value, page: "1" },
      ),
    [setUrlState],
  );
  const clearFilters = useCallback(
    () =>
      setUrlState({
        status: "",
        category: "",
        location: "",
        manufacturer: "",
        model: "",
        assigned: "all",
        page: "1",
      }),
    [setUrlState],
  );

  // Convenience setters that update URL state
  const setFilterValue = useCallback(
    (v: string) => setUrlState({ search: v, page: "1" }),
    [setUrlState],
  );
  const setPage = useCallback(
    (p: number) => setUrlState({ page: String(p) }),
    [setUrlState],
  );
  const setRowsPerPage = useCallback(
    (v: string) => setUrlState({ pageSize: v, page: "1" }),
    [setUrlState],
  );
  const setStatusFilter = useCallback(
    (s: Set<string>) =>
      setUrlState({
        // Every status selected is the same as no status filter.
        status: s.size === status.length ? "" : Array.from(s).join(","),
        page: "1",
      }),
    [setUrlState, status],
  );

  // -- Local-only state (not shareable via URL) --
  const [selectedKeys, setSelectedKeys] = useState(new Set([]));
  const [deleteButtonActive, setDeleteButtonActive] = useState(false);
  const [persistedColumns, setPersistedColumns] = usePersistentState<string[]>(
    "columns:assets",
    INITIAL_VISIBLE_COLUMNS,
  );
  const visibleColumns = useMemo(
    () => new Set(persistedColumns),
    [persistedColumns],
  );
  const setVisibleColumns = useCallback(
    (s: Set<string>) => setPersistedColumns(Array.from(s)),
    [setPersistedColumns],
  );
  const [assetsData, setAssetsData] = useState(data);
  const [userAssetsData, setUserAssetsData] = useState(userAssets);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [lastUpdated, setLastUpdated] = useState(null);
  const [now, setNow] = useState(null);
  const [mounted, setMounted] = useState(false);

  const [isAssignModalOpen, setIsAssignModalOpen] = useState(false);
  const [isQRCodeModalOpen, setIsQRCodeModalOpen] = useState(false);
  const [isStatusModalOpen, setIsStatusModalOpen] = useState(false);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [isLabelModalOpen, setIsLabelModalOpen] = useState(false);
  const [isBulkStatusModalOpen, setIsBulkStatusModalOpen] = useState(false);
  const [isBulkLocationModalOpen, setIsBulkLocationModalOpen] = useState(false);
  const [bulkStatusId, setBulkStatusId] = useState("");
  const [bulkLocationId, setBulkLocationId] = useState("");
  const [bulkUpdating, setBulkUpdating] = useState(false);

  const [selectedAsset, setSelectedAsset] = useState(null);
  const [selectedUser, setSelectedUser] = useState(null);
  const [requestDialogOpen, setRequestDialogOpen] = useState(false);
  const [requestingAsset, setRequestingAsset] = useState<{
    id: string;
    name: string;
  } | null>(null);
  const [returnDialogOpen, setReturnDialogOpen] = useState(false);
  const [returningAsset, setReturningAsset] = useState<{
    id: string;
    name: string;
  } | null>(null);
  const [deleteMode, setDeleteMode] = useState("single");
  const [confirmAssigned, setConfirmAssigned] = useState(false);

  // Status workflow transitions for filtering allowed status changes
  const [statusTransitions, setStatusTransitions] = useState<
    Array<{ fromStatusId: string; toStatusId: string }>
  >([]);
  const [hasTransitions, setHasTransitions] = useState(false);

  useEffect(() => {
    const fetchTransitions = async () => {
      try {
        const res = await fetch("/api/status-transitions");
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data) && data.length > 0) {
            setStatusTransitions(data);
            setHasTransitions(true);
          }
        }
      } catch {
        // Transitions not available — fall back to showing all statuses
      }
    };
    fetchTransitions();
  }, []);

  // Virtual scrolling setup for "All" mode
  const virtualScrollRef = useRef<HTMLDivElement>(null);

  const handleStatusUpdate = useCallback(
    async (assetId, statusId) => {
      try {
        const res = await fetch("/api/asset/updateStatus", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ assetId, statusTypeId: statusId }),
        });
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          throw new Error(err?.error || "Failed to update status");
        }
        const updated = await res.json();
        toast.success("Status updated", { description: updated.assettag });
        setAssetsData((prev) =>
          prev.map((a) =>
            a.assetid === assetId
              ? { ...a, statustypeid: updated.statustypeid }
              : a,
          ),
        );
      } catch (e) {
        console.error(e);
        toast.error("Status update failed", { description: e.message });
      }
    },
    [setAssetsData],
  );

  const handleDelete = useCallback(
    async (assetId) => {
      try {
        const response = await fetch("/api/asset/deleteAsset/", {
          method: "DELETE",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ assetId }),
        });

        if (!response.ok) {
          toast.error("Error deleting asset");
          throw new Error("Error deleting asset");
        }

        const result = await response.json();

        toast.success(result.message, {
          description: `${assetId} deleted successfully`,
        });

        setAssetsData((prevItems) =>
          prevItems.filter((item) => item.assetid !== assetId),
        );
        setUserAssetsData((prev) =>
          prev.filter((ua) => ua.assetid !== assetId),
        );
      } catch (error) {
        toast.error("Error deleting asset", { description: error });
        console.error(error);
      }
    },
    [setAssetsData, setUserAssetsData],
  );

  const handleAssign = useCallback(
    async (assetId, userId) => {
      try {
        const response = await fetch("/api/userAssets/assign/", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ assetId: assetId, userId: userId }),
        });

        if (!response.ok) {
          toast.error("Error assigning asset");
          const errorData = await response.json();
          throw new Error(errorData.error || "Error assigning asset");
        }

        const result = await response.json();
        toast.success("Entry assigned successfully");
        // Update local userAssets mapping so UI reflects change immediately
        setUserAssetsData((prev) => {
          const existing = prev.find((ua) => ua.assetid === assetId);
          if (existing) {
            return prev.map((ua) =>
              ua.assetid === assetId
                ? {
                    ...ua,
                    userid: userId,
                    change_date: new Date().toISOString(),
                  }
                : ua,
            );
          }
          return [
            ...prev,
            {
              userassetsid:
                result?.userAsset?.userassetsid || `${assetId}-${userId}`,
              assetid: assetId,
              userid: userId,
              creation_date: new Date().toISOString(),
              change_date: new Date().toISOString(),
            },
          ];
        });
        // Also reflect status = Active locally if we can resolve it
        const active = status.find(
          (s) => s.statustypename?.toLowerCase() === "active",
        );
        if (active) {
          setAssetsData((prev) =>
            prev.map((a) =>
              a.assetid === assetId
                ? { ...a, statustypeid: active.statustypeid }
                : a,
            ),
          );
        }
      } catch (error) {
        console.error("Error:", error);
        toast.error("Failed to assign asset", {
          description:
            error instanceof Error ? error.message : "Please try again.",
        });
      }
    },
    [setAssetsData, setUserAssetsData, status],
  );

  const handleUnassign = useCallback(
    async (assetId, userId) => {
      try {
        const response = await fetch("/api/userAssets/unassign/", {
          method: "DELETE",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ assetId, userId }),
        });

        if (!response.ok) {
          const errorData = await response.json();
          throw new Error(errorData.error || "Error unassigning asset");
        }

        setUserAssetsData((prev) =>
          prev.filter((ua) => ua.assetid !== assetId),
        );
        // Reflect status = Available locally if we can resolve it
        const available = status.find(
          (s) => s.statustypename?.toLowerCase() === "available",
        );
        if (available) {
          setAssetsData((prev) =>
            prev.map((a) =>
              a.assetid === assetId
                ? { ...a, statustypeid: available.statustypeid }
                : a,
            ),
          );
        }
      } catch (error) {
        console.error("Error:", error);
        toast.error("Failed to unassign asset", {
          description:
            error instanceof Error ? error.message : "Please try again.",
        });
      }
    },
    [setAssetsData, setUserAssetsData, status],
  );

  const handleBulkStatusChange = useCallback(async () => {
    if (!bulkStatusId || selectedKeys.size === 0) return;
    setBulkUpdating(true);
    try {
      const ids = Array.from(selectedKeys);
      const results = await Promise.all(
        ids.map(async (assetId) => {
          const res = await fetch("/api/asset/updateStatus", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ assetId, statusTypeId: bulkStatusId }),
          });
          return { assetId, ok: res.ok };
        }),
      );
      const succeededIds = new Set(
        results.filter((r) => r.ok).map((r) => r.assetId),
      );
      const failedCount = results.length - succeededIds.size;

      // Only reflect the assets that actually changed on the server.
      setAssetsData((prev) =>
        prev.map((a) =>
          succeededIds.has(a.assetid)
            ? { ...a, statustypeid: bulkStatusId }
            : a,
        ),
      );
      if (failedCount === 0) {
        toast.success(`Status updated for ${succeededIds.size} asset(s)`);
      } else {
        toast.warning(
          `Updated ${succeededIds.size} of ${results.length} asset(s); ${failedCount} failed`,
        );
      }
      setIsBulkStatusModalOpen(false);
      setBulkStatusId("");
      setSelectedKeys(new Set([]));
    } catch (e) {
      toast.error("Bulk status update failed", { description: e.message });
    } finally {
      setBulkUpdating(false);
    }
  }, [bulkStatusId, selectedKeys, setAssetsData]);

  const handleBulkLocationChange = useCallback(async () => {
    if (!bulkLocationId || selectedKeys.size === 0) return;
    setBulkUpdating(true);
    try {
      const ids = Array.from(selectedKeys);
      const results = await Promise.all(
        ids.map(async (assetId) => {
          const res = await fetch("/api/asset", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              assetid: assetId,
              locationid: bulkLocationId,
            }),
          });
          return { assetId, ok: res.ok };
        }),
      );
      const succeededIds = new Set(
        results.filter((r) => r.ok).map((r) => r.assetId),
      );
      const failedCount = results.length - succeededIds.size;

      setAssetsData((prev) =>
        prev.map((a) =>
          succeededIds.has(a.assetid)
            ? { ...a, locationid: bulkLocationId }
            : a,
        ),
      );
      if (failedCount === 0) {
        toast.success(`Location updated for ${succeededIds.size} asset(s)`);
      } else {
        toast.warning(
          `Updated ${succeededIds.size} of ${results.length} asset(s); ${failedCount} failed`,
        );
      }
      setIsBulkLocationModalOpen(false);
      setBulkLocationId("");
      setSelectedKeys(new Set([]));
    } catch (e) {
      toast.error("Bulk location update failed", { description: e.message });
    } finally {
      setBulkUpdating(false);
    }
  }, [bulkLocationId, selectedKeys, setAssetsData]);

  const handleUserSelection = (value) => {
    // Check if value is empty or null and set selectedUser accordingly
    if (!value || value.size === 0 || (typeof value === "string" && !value)) {
      setSelectedUser(null);
    } else if (value instanceof Set) {
      // If it's a Set, get the first value
      setSelectedUser(
        value.values().next().value ||
          (value as Set<string> & { anchorKey?: string }).anchorKey,
      );
    } else {
      // Otherwise use the value directly (string from Select)
      setSelectedUser(value);
    }
  };

  //does not work
  const qrRef = useRef(null);
  const handleDownload = useCallback(() => {
    const canvas = qrRef.current?.querySelector("canvas");
    if (canvas) {
      const url = canvas.toDataURL("image/png");
      const link = document.createElement("a");
      link.href = url;
      link.download = `QRCode_${selectedAsset?.assettag}.png`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } else {
      console.error("Canvas not found");
    }
  }, [selectedAsset]);

  useEffect(() => {
    setDeleteButtonActive(selectedKeys.size > 0);
  }, [selectedKeys]);

  const handleOpenModal = useCallback((asset, target) => {
    switch (target) {
      case "assign":
        setSelectedAsset(asset);
        setIsAssignModalOpen(true);
        break;
      case "status":
        setSelectedAsset(asset);
        setIsStatusModalOpen(true);
        break;
      case "delete":
        setSelectedAsset(asset);
        setDeleteMode("single");
        setIsDeleteModalOpen(true);
        break;
      case "delete-bulk":
        setSelectedAsset(null);
        setDeleteMode("bulk");
        setIsDeleteModalOpen(true);
        break;
      case "qrcode":
        setSelectedAsset(asset);
        setIsQRCodeModalOpen(true);
        break;
      case "label":
        setSelectedAsset(asset);
        setIsLabelModalOpen(true);
        break;
      default:
        break;
    }
  }, []);

  const headerColumns = useMemo(() => {
    if (visibleColumns.size === columns?.length) return columns;

    return columns?.filter((column) =>
      Array.from(visibleColumns).includes(column.uid),
    );
  }, [visibleColumns, columns]);

  const filteredItems = useMemo(
    () =>
      filterAssets<(typeof assetsData)[number]>(
        assetsData,
        filters,
        userAssetsData,
      ),
    [assetsData, filters, userAssetsData],
  );

  // Models in use by the selected manufacturer's assets (models have no
  // manufacturer of their own).
  const modelOptions = useMemo(() => {
    if (!filters.manufacturerId) return models;
    const used = new Set(
      assetsData
        .filter((a) => a.manufacturerid === filters.manufacturerId)
        .map((a) => a.modelid),
    );
    return models.filter((m) => used.has(m.modelid));
  }, [models, assetsData, filters.manufacturerId]);

  const pages = Math.max(1, Math.ceil(filteredItems.length / rowsPerPage));

  // Sort the whole filtered list first, then cut the page, so the order holds
  // across pages.
  const sortedFilteredItems = useMemo(
    () =>
      sortAssets(filteredItems, sortDescriptor, {
        locations,
        manufacturers,
        models,
        categories,
        status,
      }),
    [
      filteredItems,
      sortDescriptor,
      locations,
      manufacturers,
      models,
      categories,
      status,
    ],
  );

  const sortedItems = useMemo(() => {
    if (showAll) return sortedFilteredItems;
    const start = (page - 1) * rowsPerPage;
    return sortedFilteredItems.slice(start, start + rowsPerPage);
  }, [page, sortedFilteredItems, rowsPerPage, showAll]);

  const virtualizer = useVirtualizer({
    count: showAll ? sortedItems.length : 0,
    getScrollElement: () => virtualScrollRef.current,
    estimateSize: () => 48,
    overscan: 15,
  });

  const virtualMeasureRef = useCallback(
    (node: HTMLTableRowElement | null) => {
      if (node) {
        const index = Number(node.dataset.index);
        if (!isNaN(index)) {
          virtualizer.measureElement(node);
        }
      }
    },
    [virtualizer],
  );

  const renderCell = useCallback(
    (asset, columnKey) => {
      const cellValue = asset[columnKey];

      switch (columnKey) {
        case "assetid":
          return (
            <Link
              href={`/assets/${asset.assetid}`}
              className="text-small text-muted-foreground hover:text-foreground font-mono hover:underline"
            >
              {asset.assetid.slice(0, 8)}...
            </Link>
          );
        case "assetname":
          return (
            <Link
              href={`/assets/${asset.assetid}`}
              className="text-small hover:text-primary font-medium capitalize hover:underline"
            >
              {asset.assetname}
            </Link>
          );
        case "assettag":
          return (
            <Link
              href={`/assets/${asset.assetid}`}
              className="text-small hover:text-primary font-medium hover:underline"
            >
              {asset.assettag}
            </Link>
          );
        case "serialnumber":
          return (
            <div className="flex flex-col">
              <p className="text-bold text-small capitalize">
                {asset.serialnumber}
              </p>
            </div>
          );
        case "belongsto":
          const userAssetEntry = userAssetsData.find(
            (ua) => ua.assetid === asset.assetid,
          );
          if (!userAssetEntry) {
            return (
              <div className="flex flex-col">
                <p className="text-bold text-small capitalize">-</p>
              </div>
            );
          }
          const belongingUser = user.find(
            (user) => user.userid === userAssetEntry.userid,
          );
          const userName = belongingUser
            ? belongingUser.firstname + " " + belongingUser.lastname
            : "-";

          return (
            <div className="flex flex-col">
              <p className="text-bold text-small capitalize">{userName}</p>
            </div>
          );
        case "manufacturerid":
          const manu = manufacturers.find(
            (manu) => manu.manufacturerid === asset.manufacturerid,
          );
          return (
            <div className="flex flex-col">
              <p className="text-bold text-small capitalize">
                {manu ? manu.manufacturername : "-"}
              </p>
            </div>
          );
        case "modelid":
          const mod = models.find((mod) => mod.modelid === asset.modelid);
          return (
            <div className="flex flex-col">
              <p className="text-bold text-small capitalize">
                {mod ? mod.modelname : "-"}
              </p>
            </div>
          );
        case "specs":
          return (
            <div className="flex flex-col">
              <p className="text-bold text-small capitalize">{asset.specs}</p>
            </div>
          );
        case "notes":
          return (
            <div className="flex flex-col">
              <p className="text-bold text-small capitalize">
                {asset.notes ? asset.notes : "-"}
              </p>
            </div>
          );
        case "statustypeid":
          const stat = status.find(
            (s) => s.statustypeid === asset.statustypeid,
          );
          const badgeVariant =
            statusColorMap[stat?.statustypename] || "default";
          return (
            <Badge className="capitalize" variant={badgeVariant}>
              {stat?.statustypename || "Unknown"}
            </Badge>
          );
        case "assetcategorytypeid":
          const cat = categories.find(
            (cat) => cat.assetcategorytypeid === asset.assetcategorytypeid,
          );
          return (
            <div className="flex flex-col">
              <p className="text-bold text-small capitalize">
                {cat ? cat.assetcategorytypename : "Unknown"}
              </p>
            </div>
          );
        case "requestable":
          return (
            <Badge variant={asset.requestable ? "default" : "destructive"}>
              {asset.requestable.toString()}
            </Badge>
          );
        case "mobile":
          return (
            <Badge variant={asset.mobile ? "default" : "destructive"}>
              {asset.mobile.toString()}
            </Badge>
          );
        case "locationid":
          // Find the matching location object based on the asset's locationid
          const location = locations.find(
            (loc) => loc.locationid === asset.locationid,
          );
          return (
            <div className="flex flex-col">
              <p className="text-bold text-small capitalize">
                {location ? location.locationname : "Unknown"}
              </p>
            </div>
          );
        case "price":
          return (
            <div className="flex flex-col">
              <p className="text-bold text-small capitalize">
                {asset.purchaseprice + "€"}
              </p>
            </div>
          );
        case "actions": {
          const assetAvailableStatusIds = new Set(
            status
              .filter((s) =>
                String(s.statustypename ?? "")
                  .toLowerCase()
                  .includes("available"),
              )
              .map((s) => s.statustypeid),
          );
          const isAvailable =
            asset.statustypeid &&
            assetAvailableStatusIds.has(asset.statustypeid);
          const isAssignedToMe =
            currentUserId &&
            userAssetsData.some(
              (ua) =>
                ua.assetid === asset.assetid && ua.userid === currentUserId,
            );
          const canRequest =
            !isAssignedToMe && (asset.requestable || isAvailable);
          return (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  aria-label="More actions"
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8"
                >
                  <MoreVertical className="h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem asChild>
                  <Link href={`/assets/${asset.assetid}`}>
                    <EyeIcon className="mr-2 h-4 w-4" />
                    View Details
                  </Link>
                </DropdownMenuItem>
                {canEdit && (
                  <DropdownMenuItem asChild>
                    <Link href={`/assets/${asset.assetid}/edit`}>
                      <EditIcon className="mr-2 h-4 w-4" />
                      Edit
                    </Link>
                  </DropdownMenuItem>
                )}
                {isAdmin && (
                  <DropdownMenuItem
                    onClick={() => handleOpenModal(asset, "assign")}
                    disabled={!asset.requestable}
                  >
                    <AssignIcon className="mr-2 h-4 w-4" />
                    Assign User
                  </DropdownMenuItem>
                )}
                {!isAdmin && mayRequest && canRequest && (
                  <DropdownMenuItem
                    onClick={() => {
                      setRequestingAsset({
                        id: asset.assetid,
                        name: asset.assetname,
                      });
                      setRequestDialogOpen(true);
                    }}
                  >
                    <CalendarPlusIcon className="mr-2 h-4 w-4" />
                    Request
                  </DropdownMenuItem>
                )}
                {!isAdmin && isAssignedToMe && (
                  <DropdownMenuItem
                    onClick={() => {
                      setReturningAsset({
                        id: asset.assetid,
                        name: asset.assetname,
                      });
                      setReturnDialogOpen(true);
                    }}
                  >
                    <Undo2Icon className="mr-2 h-4 w-4" />
                    Return
                  </DropdownMenuItem>
                )}
                {canEdit && <DropdownMenuSeparator />}
                {canEdit && (
                  <DropdownMenuItem
                    onClick={() => handleOpenModal(asset, "status")}
                  >
                    <Status className="mr-2 h-4 w-4" />
                    Change Status
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem
                  onClick={() => handleOpenModal(asset, "qrcode")}
                >
                  <QrCode className="mr-2 h-4 w-4" />
                  QR Code
                </DropdownMenuItem>
                {canPrintLabels && (
                  <DropdownMenuItem
                    onClick={() => handleOpenModal(asset, "label")}
                  >
                    <Label className="mr-2 h-4 w-4" />
                    Print Label
                  </DropdownMenuItem>
                )}
                {canDelete && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      className="text-destructive focus:text-destructive"
                      onClick={() => handleOpenModal(asset, "delete")}
                    >
                      <DeleteIcon className="mr-2 h-4 w-4" />
                      Delete
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          );
        }
        default:
          return cellValue;
      }
    },
    [
      locations,
      status,
      manufacturers,
      models,
      categories,
      user,
      userAssetsData,
      handleOpenModal,
      isAdmin,
      canEdit,
      canDelete,
      canPrintLabels,
      currentUserId,
      mayRequest,
      setRequestingAsset,
      setRequestDialogOpen,
    ],
  );

  const onSearchChange = useCallback(
    (value) => {
      setFilterValue(value);
    },
    [setFilterValue],
  );

  const refreshData = useCallback(
    async (auto = false) => {
      try {
        setIsRefreshing(true);
        const [assetsRes, userAssetsRes] = await Promise.all([
          fetch("/api/asset"),
          fetch("/api/userAssets"),
        ]);
        if (!assetsRes.ok) throw new Error("Failed to refresh assets");
        if (!userAssetsRes.ok) throw new Error("Failed to refresh assignments");
        const [assetsJson, userAssetsJson] = await Promise.all([
          assetsRes.json(),
          userAssetsRes.json(),
        ]);

        let refreshedAssets = assetsJson || [];
        const refreshedUserAssets = userAssetsJson || [];

        // Non-admin self-service filter: only show assigned + available assets
        if (!isAdmin && currentUserId) {
          const assignedAssetIds = new Set(
            refreshedUserAssets
              .filter((ua) => ua.userid === currentUserId)
              .map((ua) => ua.assetid),
          );
          const availableStatusIds = new Set(
            status
              .filter((s) =>
                String(s.statustypename ?? "")
                  .toLowerCase()
                  .includes("available"),
              )
              .map((s) => s.statustypeid),
          );
          refreshedAssets = refreshedAssets.filter(
            (a) =>
              assignedAssetIds.has(a.assetid) ||
              (a.statustypeid && availableStatusIds.has(a.statustypeid)),
          );
        }

        setAssetsData(refreshedAssets);
        setUserAssetsData(refreshedUserAssets);
        setLastUpdated(new Date());
        if (auto) {
          toast("Table refreshed");
        }
      } catch (e) {
        console.error(e);
        toast.error("Refresh failed", { description: (e as Error).message });
      } finally {
        setIsRefreshing(false);
      }
    },
    [isAdmin, currentUserId, status],
  );

  // Auto refresh when returning to tab or when page becomes visible
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "visible") refreshData(true);
    };
    const handleFocus = refreshData.bind(null, true);
    window.addEventListener("focus", handleFocus);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("focus", handleFocus);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [refreshData]);

  useEffect(() => {
    setLastUpdated(new Date());
    setMounted(true);
  }, []);

  // Keep a ticking clock for relative time display
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  // Keyboard shortcut: press "r" to refresh (ignored while typing in inputs)
  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key !== "r" && e.key !== "R") return;
      const target = e.target;
      const tag = target?.tagName?.toLowerCase();
      const isEditable =
        target?.isContentEditable ||
        tag === "input" ||
        tag === "textarea" ||
        tag === "select";
      if (isEditable) return;
      e.preventDefault();
      refreshData();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [refreshData]);

  const formatRelativeTime = useCallback((from, to) => {
    if (!from) return "-";
    const diff = Math.max(0, Math.floor((to - from) / 1000)); // seconds
    if (diff < 5) return "just now";
    if (diff < 60) return `${diff}s ago`;
    const mins = Math.floor(diff / 60);
    if (mins < 60) return `${mins}m ago`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return `${hours}h ago`;
    const days = Math.floor(hours / 24);
    return `${days}d ago`;
  }, []);

  const topContent = useMemo(() => {
    const handleStatusToggle = (statusUid: string) => {
      // No status filter means every status is ticked.
      const currentFilter = new Set<string>(
        statusFilter.size > 0
          ? statusFilter
          : status.map((s) => s.statustypeid),
      );
      if (currentFilter.has(statusUid)) {
        currentFilter.delete(statusUid);
      } else {
        currentFilter.add(statusUid);
      }
      setStatusFilter(currentFilter);
    };

    const handleColumnToggle = (columnUid: string) => {
      const currentColumns = new Set(visibleColumns);
      if (currentColumns.has(columnUid)) {
        currentColumns.delete(columnUid);
      } else {
        currentColumns.add(columnUid);
      }
      setVisibleColumns(currentColumns);
    };

    const currentColumnsSet = visibleColumns;
    const filterSelects = [
      {
        key: "category" as const,
        label: "Category",
        allLabel: "All categories",
        value: filters.categoryId,
        options: categories.map((c) => ({
          value: c.assetcategorytypeid,
          label: c.assetcategorytypename,
        })),
      },
      {
        key: "location" as const,
        label: "Location",
        allLabel: "All locations",
        value: filters.locationId,
        options: locations.map((l) => ({
          value: l.locationid,
          label: l.locationname,
        })),
      },
      {
        key: "manufacturer" as const,
        label: "Manufacturer",
        allLabel: "All manufacturers",
        value: filters.manufacturerId,
        options: manufacturers.map((m) => ({
          value: m.manufacturerid,
          label: m.manufacturername,
        })),
      },
      {
        key: "model" as const,
        label: "Model",
        allLabel: "All models",
        value: filters.modelId,
        options: modelOptions.map((m) => ({
          value: m.modelid,
          label: m.modelname,
        })),
      },
    ];

    return (
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="relative w-full sm:w-auto sm:max-w-[44%] sm:flex-1">
            <SearchIcon className="text-muted-foreground absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2" />
            <Input
              className="pl-9"
              placeholder="Search for an Item..."
              value={filterValue}
              onChange={(e) => onSearchChange(e.target.value)}
            />
          </div>
          <div className="flex flex-wrap gap-2 sm:gap-3">
            <Select
              value={`${sortDescriptor.column}:${sortDescriptor.direction}`}
              onValueChange={(v) => {
                const [col, dir] = v.split(":");
                setSortDescriptor({ column: col, direction: dir });
              }}
            >
              <SelectTrigger className="hidden w-[160px] sm:flex">
                <SelectValue placeholder="Sort by..." />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="creation_date:descending">
                  Newest first
                </SelectItem>
                <SelectItem value="creation_date:ascending">
                  Oldest first
                </SelectItem>
                <SelectItem value="assetname:ascending">Name A–Z</SelectItem>
                <SelectItem value="assetname:descending">Name Z–A</SelectItem>
                <SelectItem value="assettag:ascending">Tag A–Z</SelectItem>
                <SelectItem value="assettag:descending">Tag Z–A</SelectItem>
              </SelectContent>
            </Select>
            <DropdownMenu>
              <DropdownMenuTrigger asChild className="hidden sm:flex">
                <Button variant="outline">
                  Columns
                  <ChevronDownIcon className="ml-2 h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-48">
                {columns.map((column) => (
                  <DropdownMenuItem
                    key={column.uid}
                    className="capitalize"
                    onSelect={(e) => {
                      e.preventDefault();
                      handleColumnToggle(column.uid);
                    }}
                  >
                    <Checkbox
                      checked={currentColumnsSet.has(column.uid)}
                      onCheckedChange={() => handleColumnToggle(column.uid)}
                      className="mr-2"
                    />
                    {capitalize(column.name)}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
            <div className="hidden sm:flex">
              <SavedFilters
                entity="asset"
                currentFilters={{
                  search: filterValue,
                  statuses: filters.statusIds,
                  category: filters.categoryId,
                  location: filters.locationId,
                  manufacturer: filters.manufacturerId,
                  model: filters.modelId,
                  assigned: filters.assignment,
                  columns: Array.from(visibleColumns),
                }}
                onApplyFilter={(saved: Record<string, unknown>) => {
                  const text = (key: string) =>
                    typeof saved[key] === "string"
                      ? (saved[key] as string)
                      : "";
                  setUrlState({
                    search: text("search"),
                    status: Array.isArray(saved.statuses)
                      ? resolveStatusIds(
                          saved.statuses as string[],
                          status,
                        ).join(",")
                      : "",
                    category: text("category"),
                    location: text("location"),
                    manufacturer: text("manufacturer"),
                    model: text("model"),
                    assigned: text("assigned") || "all",
                    page: "1",
                  });
                  if (saved.columns)
                    setVisibleColumns(new Set(saved.columns as string[]));
                }}
              />
            </div>
            {(canEdit || canDelete) && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild className="hidden sm:flex">
                  <Button variant="outline" disabled={!deleteButtonActive}>
                    Bulk Edit
                    <ChevronDownIcon className="ml-2 h-4 w-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {canEdit && (
                    <>
                      <DropdownMenuItem
                        onClick={() => setIsBulkStatusModalOpen(true)}
                      >
                        Change Status
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onClick={() => setIsBulkLocationModalOpen(true)}
                      >
                        Change Location
                      </DropdownMenuItem>
                    </>
                  )}
                  {canPrintLabels && (
                    <DropdownMenuItem
                      onClick={() => {
                        const selected = assetsData.filter((a) =>
                          selectedKeys.has(a.assetid),
                        );
                        if (selected.length > 0) {
                          setSelectedAsset(null);
                          setIsLabelModalOpen(true);
                        }
                      }}
                    >
                      Print Labels
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem
                    onClick={async () => {
                      const ids = Array.from(selectedKeys);
                      if (ids.length === 0) return;
                      try {
                        const res = await fetch("/api/asset/qrcode/bulk", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ assetIds: ids }),
                        });
                        if (!res.ok) throw new Error();
                        const blob = await res.blob();
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement("a");
                        a.href = url;
                        a.download = `qr-codes-${Date.now()}.pdf`;
                        a.click();
                        URL.revokeObjectURL(url);
                        toast.success("QR sheet downloaded");
                      } catch (err) {
                        console.error("Failed to download QR sheet", err);
                        toast.error("Failed to download QR sheet");
                      }
                    }}
                  >
                    Download QR Sheet
                  </DropdownMenuItem>
                  {canDelete && (
                    <DropdownMenuItem
                      className="text-destructive focus:text-destructive"
                      onClick={() => handleOpenModal(null, "delete-bulk")}
                    >
                      Delete Entries
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            <Button
              variant="outline"
              className="hidden sm:inline-flex"
              onClick={() => refreshData()}
              disabled={isRefreshing}
            >
              {isRefreshing ? "Refreshing..." : "Refresh"}
            </Button>
            {canCreate && (
              <Button asChild>
                <Link href="assets/create/">
                  <PlusIcon className="mr-2 h-4 w-4" />
                  Add New
                </Link>
              </Button>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm">
                Status
                {statusFilter.size > 0 && (
                  <span className="text-muted-foreground ml-1 tabular-nums">
                    {statusFilter.size}
                  </span>
                )}
                <ChevronDownIcon className="ml-1 h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-52">
              {status.map((stat) => (
                <DropdownMenuItem
                  key={stat.statustypeid}
                  onSelect={(e) => {
                    e.preventDefault();
                    handleStatusToggle(stat.statustypeid);
                  }}
                >
                  <Checkbox
                    checked={
                      statusFilter.size === 0 ||
                      statusFilter.has(stat.statustypeid)
                    }
                    onCheckedChange={() =>
                      handleStatusToggle(stat.statustypeid)
                    }
                    className="mr-2"
                  />
                  {stat.statustypename}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          {filterSelects.map((f) => (
            <Select
              key={f.key}
              value={f.value || "all"}
              onValueChange={(v) => setFilter(f.key, v === "all" ? "" : v)}
            >
              <SelectTrigger className="h-8 w-auto min-w-36">
                <SelectValue placeholder={f.label} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{f.allLabel}</SelectItem>
                {f.options.map((o) => (
                  <SelectItem key={o.value} value={o.value}>
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ))}
          <Select
            value={filters.assignment}
            onValueChange={(v) => setFilter("assigned", v)}
          >
            <SelectTrigger className="h-8 w-auto min-w-36">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Assigned or not</SelectItem>
              <SelectItem value="assigned">Assigned</SelectItem>
              <SelectItem value="unassigned">Unassigned</SelectItem>
            </SelectContent>
          </Select>
          {hasActiveFilters(filters) && (
            <Button variant="ghost" size="sm" onClick={clearFilters}>
              Clear filters
            </Button>
          )}
        </div>
        <div className="flex items-center justify-between">
          <span className="text-muted-foreground text-sm">
            {filteredItems.length === assetsData.length
              ? `Total: ${assetsData.length} Entries`
              : `${filteredItems.length} of ${assetsData.length} Entries`}
          </span>
          <span
            className="text-muted-foreground text-sm"
            suppressHydrationWarning
          >
            Last updated:{" "}
            {mounted && now ? formatRelativeTime(lastUpdated, now) : "-"}
          </span>
          <div className="flex items-center gap-2">
            <span className="text-muted-foreground text-sm">
              Rows per page:
            </span>
            <Select
              value={showAll ? "all" : String(rowsPerPage)}
              onValueChange={(value) => {
                setRowsPerPage(value);
              }}
            >
              <SelectTrigger className="w-20">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {selectOptions.map((option) => (
                  <SelectItem key={option.value} value={String(option.value)}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      </div>
    );
  }, [
    filterValue,
    statusFilter,
    filters,
    filteredItems.length,
    modelOptions,
    categories,
    locations,
    manufacturers,
    status,
    setFilter,
    clearFilters,
    setUrlState,
    visibleColumns,
    onSearchChange,
    deleteButtonActive,
    columns,
    rowsPerPage,
    assetsData,
    selectOptions,
    handleOpenModal,
    isRefreshing,
    refreshData,
    mounted,
    now,
    lastUpdated,
    formatRelativeTime,
    selectedKeys,
    setRowsPerPage,
    setStatusFilter,
    setVisibleColumns,
    showAll,
    canCreate,
    canEdit,
    canDelete,
    canPrintLabels,
    sortDescriptor,
    setSortDescriptor,
  ]);

  const bottomContent = useMemo(() => {
    return (
      <div className="flex items-center justify-between px-2 py-2">
        <span className="text-muted-foreground text-sm">
          {selectedKeys.size === assetsData.length && assetsData.length > 0
            ? "All items selected"
            : `${selectedKeys.size} of ${assetsData.length} selected`}
        </span>
        {!showAll && (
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
              disabled={page >= pages}
            >
              Next
            </Button>
          </div>
        )}
        {showAll && (
          <span className="text-muted-foreground text-sm">
            Showing all {filteredItems.length} entries (virtual scroll)
          </span>
        )}
      </div>
    );
  }, [
    selectedKeys,
    page,
    pages,
    assetsData.length,
    showAll,
    filteredItems.length,
    setPage,
  ]);

  return (
    <div className="w-full space-y-4">
      {topContent}
      {/* Mobile: Card view */}
      <div className="block space-y-3 lg:hidden">
        {sortedItems.length === 0 ? (
          <div className="shadow-border rounded-md p-8 text-center">
            <p className="text-muted-foreground text-sm">No assets found</p>
          </div>
        ) : (
          sortedItems.map((item) => {
            const stat = status.find(
              (s) => s.statustypeid === item.statustypeid,
            );
            const cat = categories.find(
              (c) => c.assetcategorytypeid === item.assetcategorytypeid,
            );
            const loc = locations.find((l) => l.locationid === item.locationid);
            const manu = manufacturers.find(
              (m) => m.manufacturerid === item.manufacturerid,
            );
            const userAssetEntry = userAssetsData.find(
              (ua) => ua.assetid === item.assetid,
            );
            const assignedUser = userAssetEntry
              ? user.find((u) => u.userid === userAssetEntry.userid)
              : null;
            const badgeVariant =
              statusColorMap[stat?.statustypename] || "default";
            const mobileAvailableStatusIds = new Set(
              status
                .filter((s: Record<string, unknown>) =>
                  String(s.statustypename ?? "")
                    .toLowerCase()
                    .includes("available"),
                )
                .map((s: Record<string, unknown>) => s.statustypeid),
            );
            const mobileIsAvailable =
              item.statustypeid &&
              mobileAvailableStatusIds.has(item.statustypeid);
            const mobileIsAssignedToMe =
              currentUserId &&
              userAssetsData.some(
                (ua: Record<string, unknown>) =>
                  ua.assetid === item.assetid && ua.userid === currentUserId,
              );
            const mobileCanRequest =
              !mobileIsAssignedToMe && (item.requestable || mobileIsAvailable);

            return (
              <Card key={item.assetid} className="overflow-hidden">
                <CardContent className="px-4 py-3">
                  <div className="mb-2 flex items-start justify-between">
                    <div className="min-w-0 flex-1">
                      <Link
                        href={`assets/${item.assetid}/`}
                        className="text-sm font-semibold hover:underline"
                      >
                        {item.assetname}
                      </Link>
                      <p className="text-muted-foreground text-xs">
                        {item.assettag}
                      </p>
                    </div>
                    <Badge
                      className="ml-2 shrink-0 capitalize"
                      variant={badgeVariant}
                    >
                      {stat?.statustypename || "Unknown"}
                    </Badge>
                  </div>
                  <div className="space-y-1 text-xs sm:text-sm">
                    <div className="flex justify-between gap-2">
                      <span className="text-muted-foreground shrink-0">
                        Serial
                      </span>
                      <span className="min-w-0 truncate text-right">
                        {item.serialnumber}
                      </span>
                    </div>
                    {cat && (
                      <div className="flex justify-between gap-2">
                        <span className="text-muted-foreground shrink-0">
                          Category
                        </span>
                        <span className="min-w-0 truncate text-right">
                          {cat.assetcategorytypename}
                        </span>
                      </div>
                    )}
                    {loc && (
                      <div className="flex justify-between gap-2">
                        <span className="text-muted-foreground shrink-0">
                          Location
                        </span>
                        <span className="min-w-0 truncate text-right">
                          {loc.locationname}
                        </span>
                      </div>
                    )}
                    {manu && (
                      <div className="flex justify-between gap-2">
                        <span className="text-muted-foreground shrink-0">
                          Manufacturer
                        </span>
                        <span className="min-w-0 truncate text-right">
                          {manu.manufacturername}
                        </span>
                      </div>
                    )}
                    {assignedUser && (
                      <div className="flex justify-between gap-2">
                        <span className="text-muted-foreground shrink-0">
                          Assigned To
                        </span>
                        <span className="min-w-0 truncate text-right">
                          {assignedUser.firstname} {assignedUser.lastname}
                        </span>
                      </div>
                    )}
                  </div>
                  <div className="mt-3 flex items-center justify-end border-t pt-2">
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          aria-label="More actions"
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8"
                        >
                          <MoreVertical className="h-4 w-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem asChild>
                          <Link href={`/assets/${item.assetid}`}>
                            <EyeIcon className="mr-2 h-4 w-4" />
                            View Details
                          </Link>
                        </DropdownMenuItem>
                        {canEdit && (
                          <DropdownMenuItem asChild>
                            <Link href={`/assets/${item.assetid}/edit`}>
                              <EditIcon className="mr-2 h-4 w-4" />
                              Edit
                            </Link>
                          </DropdownMenuItem>
                        )}
                        {isAdmin && (
                          <DropdownMenuItem
                            onClick={() => handleOpenModal(item, "assign")}
                            disabled={!item.requestable}
                          >
                            <AssignIcon className="mr-2 h-4 w-4" />
                            Assign User
                          </DropdownMenuItem>
                        )}
                        {!isAdmin && mayRequest && mobileCanRequest && (
                          <DropdownMenuItem
                            onClick={() => {
                              setRequestingAsset({
                                id: item.assetid,
                                name: item.assetname,
                              });
                              setRequestDialogOpen(true);
                            }}
                          >
                            <CalendarPlusIcon className="mr-2 h-4 w-4" />
                            Request
                          </DropdownMenuItem>
                        )}
                        {canEdit && <DropdownMenuSeparator />}
                        {canEdit && (
                          <DropdownMenuItem
                            onClick={() => handleOpenModal(item, "status")}
                          >
                            <Status className="mr-2 h-4 w-4" />
                            Change Status
                          </DropdownMenuItem>
                        )}
                        <DropdownMenuItem
                          onClick={() => handleOpenModal(item, "qrcode")}
                        >
                          <QrCode className="mr-2 h-4 w-4" />
                          QR Code
                        </DropdownMenuItem>
                        {canPrintLabels && (
                          <DropdownMenuItem
                            onClick={() => handleOpenModal(item, "label")}
                          >
                            <Label className="mr-2 h-4 w-4" />
                            Print Label
                          </DropdownMenuItem>
                        )}
                        {canDelete && (
                          <>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                              onClick={() => handleOpenModal(item, "delete")}
                              className="text-destructive focus:text-destructive"
                            >
                              <DeleteIcon className="mr-2 h-4 w-4" />
                              Delete
                            </DropdownMenuItem>
                          </>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </CardContent>
              </Card>
            );
          })
        )}
      </div>

      {/* Desktop: Table view */}
      {showAll ? (
        <div
          ref={virtualScrollRef}
          className="shadow-border hidden w-full overflow-auto rounded-md lg:block"
          style={{ maxHeight: 600 }}
        >
          <Table>
            <TableHeader className="bg-background sticky top-0 z-10">
              <TableRow>
                <TableHead className="w-12">
                  <Checkbox
                    checked={
                      sortedItems.length > 0 &&
                      sortedItems.every((i) => selectedKeys.has(i.assetid))
                    }
                    ref={(el) => {
                      if (el) {
                        const some = sortedItems.some((i) =>
                          selectedKeys.has(i.assetid),
                        );
                        const all =
                          sortedItems.length > 0 &&
                          sortedItems.every((i) => selectedKeys.has(i.assetid));
                        Object.assign(el, { indeterminate: some && !all });
                      }
                    }}
                    onCheckedChange={(checked) => {
                      if (checked) {
                        setSelectedKeys(
                          new Set(sortedItems.map((i) => i.assetid)),
                        );
                      } else {
                        setSelectedKeys(new Set());
                      }
                    }}
                  />
                </TableHead>
                {headerColumns.map((column) => (
                  <TableHead
                    key={column.uid}
                    className={column.uid === "actions" ? "text-center" : ""}
                  >
                    {column.name}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {sortedItems.length === 0 ? (
                <TableRow>
                  <TableCell
                    colSpan={headerColumns.length + 1}
                    className="text-center"
                  >
                    No assets found
                  </TableCell>
                </TableRow>
              ) : (
                <>
                  {virtualizer.getVirtualItems().length > 0 && (
                    <tr aria-hidden="true">
                      <td
                        aria-hidden="true"
                        colSpan={headerColumns.length + 1}
                        style={{
                          height: virtualizer.getVirtualItems()[0].start,
                          padding: 0,
                        }}
                      />
                    </tr>
                  )}
                  {virtualizer.getVirtualItems().map((virtualRow) => {
                    const item = sortedItems[virtualRow.index];
                    return (
                      <TableRow
                        key={item.assetid}
                        data-index={virtualRow.index}
                        ref={virtualMeasureRef}
                      >
                        <TableCell>
                          <Checkbox
                            checked={selectedKeys.has(item.assetid)}
                            onCheckedChange={(checked) => {
                              const next = new Set(selectedKeys);
                              if (checked) {
                                next.add(item.assetid);
                              } else {
                                next.delete(item.assetid);
                              }
                              setSelectedKeys(next);
                            }}
                          />
                        </TableCell>
                        {headerColumns.map((column) => (
                          <TableCell key={column.uid}>
                            {renderCell(item, column.uid)}
                          </TableCell>
                        ))}
                      </TableRow>
                    );
                  })}
                  {virtualizer.getVirtualItems().length > 0 && (
                    <tr aria-hidden="true">
                      <td
                        aria-hidden="true"
                        colSpan={headerColumns.length + 1}
                        style={{
                          height:
                            virtualizer.getTotalSize() -
                            virtualizer.getVirtualItems()[
                              virtualizer.getVirtualItems().length - 1
                            ].end,
                          padding: 0,
                        }}
                      />
                    </tr>
                  )}
                </>
              )}
            </TableBody>
          </Table>
        </div>
      ) : (
        <div className="shadow-border hidden w-full overflow-x-auto rounded-md lg:block">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-12">
                  <Checkbox
                    checked={
                      sortedItems.length > 0 &&
                      sortedItems.every((i) => selectedKeys.has(i.assetid))
                    }
                    ref={(el) => {
                      if (el) {
                        const some = sortedItems.some((i) =>
                          selectedKeys.has(i.assetid),
                        );
                        const all =
                          sortedItems.length > 0 &&
                          sortedItems.every((i) => selectedKeys.has(i.assetid));
                        Object.assign(el, { indeterminate: some && !all });
                      }
                    }}
                    onCheckedChange={(checked) => {
                      if (checked) {
                        setSelectedKeys(
                          new Set(sortedItems.map((i) => i.assetid)),
                        );
                      } else {
                        setSelectedKeys(new Set());
                      }
                    }}
                  />
                </TableHead>
                {headerColumns.map((column) => (
                  <TableHead
                    key={column.uid}
                    className={column.uid === "actions" ? "text-center" : ""}
                  >
                    {column.name}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {sortedItems.length === 0 ? (
                <TableRow>
                  <TableCell
                    colSpan={headerColumns.length + 1}
                    className="text-center"
                  >
                    No assets found
                  </TableCell>
                </TableRow>
              ) : (
                sortedItems.map((item) => (
                  <TableRow key={item.assetid}>
                    <TableCell>
                      <Checkbox
                        checked={selectedKeys.has(item.assetid)}
                        onCheckedChange={(checked) => {
                          const next = new Set(selectedKeys);
                          if (checked) {
                            next.add(item.assetid);
                          } else {
                            next.delete(item.assetid);
                          }
                          setSelectedKeys(next);
                        }}
                      />
                    </TableCell>
                    {headerColumns.map((column) => (
                      <TableCell key={column.uid}>
                        {renderCell(item, column.uid)}
                      </TableCell>
                    ))}
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      )}
      {bottomContent}
      <Dialog open={isAssignModalOpen} onOpenChange={setIsAssignModalOpen}>
        <DialogContent className="sm:max-w-lg">
          {(() => {
            const assignedUser = userAssetsData.find(
              (ua) => ua.assetid === selectedAsset?.assetid,
            );
            const assignedUserId = assignedUser ? assignedUser.userid : null;

            return (
              <>
                <DialogHeader>
                  <DialogTitle>
                    {assignedUser && selectedAsset
                      ? `Update User for ${selectedAsset?.assetname} from ${
                          user.find(
                            (user) => user.userid === assignedUser.userid,
                          )?.firstname ?? "Unknown"
                        }`
                      : `Assign User to ${selectedAsset?.assetname}`}
                  </DialogTitle>
                </DialogHeader>
                <div className="py-4">
                  <Select
                    value={
                      selectedUser
                        ? String(selectedUser)
                        : assignedUserId
                          ? String(assignedUserId)
                          : ""
                    }
                    onValueChange={(value) =>
                      handleUserSelection(new Set([value]))
                    }
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue placeholder="Select a user" />
                    </SelectTrigger>
                    <SelectContent>
                      {assignableUsers(user as AssetUser[], assignedUserId).map(
                        (u) => (
                          <SelectItem key={u.userid} value={String(u.userid)}>
                            {u.firstname + " " + u.lastname}
                          </SelectItem>
                        ),
                      )}
                    </SelectContent>
                  </Select>
                </div>
                <DialogFooter>
                  <Button
                    variant="outline"
                    onClick={() => setIsAssignModalOpen(false)}
                  >
                    Close
                  </Button>
                  {assignedUser ? (
                    <>
                      <Button
                        variant="destructive"
                        onClick={() => {
                          handleUnassign(
                            selectedAsset?.assetid,
                            assignedUser.userid,
                          );
                          setTimeout(() => {
                            setSelectedUser(null);
                          }, 500);
                          setIsAssignModalOpen(false);
                        }}
                      >
                        Remove
                      </Button>
                      <Button
                        disabled={!selectedUser}
                        onClick={() => {
                          handleAssign(selectedAsset?.assetid, selectedUser);
                          setTimeout(() => {
                            setSelectedUser(null);
                          }, 500);
                          setIsAssignModalOpen(false);
                        }}
                      >
                        Update
                      </Button>
                    </>
                  ) : (
                    <Button
                      disabled={!selectedUser}
                      onClick={() => {
                        handleAssign(selectedAsset?.assetid, selectedUser);
                        setTimeout(() => {
                          setSelectedUser(null);
                        }, 500);
                        setIsAssignModalOpen(false);
                      }}
                    >
                      Assign
                    </Button>
                  )}
                </DialogFooter>
              </>
            );
          })()}
        </DialogContent>
      </Dialog>
      <Dialog open={isDeleteModalOpen} onOpenChange={setIsDeleteModalOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {deleteMode === "bulk"
                ? `Delete ${selectedKeys.size === assetsData.length ? assetsData.length : selectedKeys.size} selected item(s)?`
                : `Delete ${selectedAsset?.assetname || "this item"}?`}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <p className="text-muted-foreground text-sm">
              This action permanently removes the asset and its user assignment.
              This cannot be undone.
            </p>
            {deleteMode === "single" && selectedAsset
              ? (() => {
                  const assigned = userAssetsData.find(
                    (ua) => ua.assetid === selectedAsset.assetid,
                  );
                  if (!assigned) return null;
                  const u = user.find((x) => x.userid === assigned.userid);
                  return (
                    <p className="text-destructive text-sm">
                      This asset is currently assigned to{" "}
                      {u ? `${u.firstname} ${u.lastname}` : "a user"}.
                    </p>
                  );
                })()
              : null}
            {deleteMode === "bulk"
              ? (() => {
                  const ids = Array.from(selectedKeys);
                  const assignedCount = userAssetsData.filter((ua) =>
                    ids.includes(ua.assetid),
                  ).length;
                  if (!assignedCount) return null;
                  return (
                    <div className="flex flex-col gap-2">
                      <p className="text-destructive text-sm">
                        {assignedCount} selected item(s) are currently assigned
                        to users.
                      </p>
                      <label
                        htmlFor="confirm-assigned-delete"
                        className="flex items-center gap-2 text-sm"
                      >
                        <Checkbox
                          id="confirm-assigned-delete"
                          checked={confirmAssigned}
                          onCheckedChange={(checked) =>
                            setConfirmAssigned(checked === true)
                          }
                        />
                        I understand and want to delete them anyway
                      </label>
                    </div>
                  );
                })()
              : null}
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setIsDeleteModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={
                deleteMode === "bulk" &&
                (() => {
                  const ids = Array.from(selectedKeys);
                  const assignedCount = userAssetsData.filter((ua) =>
                    ids.includes(ua.assetid),
                  ).length;
                  return assignedCount > 0 && !confirmAssigned;
                })()
              }
              onClick={async () => {
                if (deleteMode === "bulk") {
                  const ids = Array.from(selectedKeys);
                  for (const id of ids) {
                    await handleDelete(id);
                  }
                  setSelectedKeys(new Set());
                  setConfirmAssigned(false);
                } else if (selectedAsset) {
                  await handleDelete(selectedAsset.assetid);
                }
                setIsDeleteModalOpen(false);
              }}
            >
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={isQRCodeModalOpen} onOpenChange={setIsQRCodeModalOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="bg-white text-black">
              QR-Code for {selectedAsset?.assettag}
            </DialogTitle>
          </DialogHeader>
          <div
            ref={qrRef}
            className="flex items-center justify-center bg-white py-4"
          >
            <QRCodeCanvas
              value={`${process.env.NEXT_PUBLIC_APP_URL || window.location.origin}/assets/${selectedAsset?.assetid}`}
              size={256}
              bgColor={"#ffffff"}
              fgColor={"#000000"}
              level={"H"}
              includeMargin={false}
            />
          </div>
          <DialogFooter className="bg-white">
            <Button
              variant="outline"
              onClick={() => setIsQRCodeModalOpen(false)}
            >
              Close
            </Button>
            <Button onClick={handleDownload}>Download</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={isStatusModalOpen} onOpenChange={setIsStatusModalOpen}>
        <DialogContent className="sm:max-w-lg">
          {(() => {
            const assignedStatus = status.find(
              (stat) => stat.statustypeid === selectedAsset?.statustypeid,
            );

            const assignedUser = userAssetsData.find(
              (ua) => ua.assetid === selectedAsset?.assetid,
            );

            const currentStatusId = selectedAsset?.statustypeid;
            let allowedStatuses = status;

            if (hasTransitions && currentStatusId) {
              // Only show statuses that are valid transitions from the current status
              const allowedIds = new Set(
                statusTransitions
                  .filter((t) => t.fromStatusId === currentStatusId)
                  .map((t) => t.toStatusId),
              );
              allowedStatuses = status.filter((s) =>
                allowedIds.has(s.statustypeid),
              );
            }

            const disabledKeys = new Set(
              assignedStatus ? [assignedStatus.statustypeid] : [],
            );

            if (assignedUser) {
              const availableStatus = status.find(
                (stat) => stat.statustypename.toLowerCase() === "available",
              );
              if (availableStatus) {
                disabledKeys.add(availableStatus.statustypeid);
              }
            } else {
              const activeStatus = status.find(
                (stat) => stat.statustypename.toLowerCase() === "active",
              );
              if (activeStatus) {
                disabledKeys.add(activeStatus.statustypeid);
              }
            }

            return (
              <>
                <DialogHeader>
                  <DialogTitle>
                    {selectedAsset &&
                      `Update Status for ${selectedAsset?.assetname}`}
                  </DialogTitle>
                </DialogHeader>
                <div className="space-y-4 py-4">
                  <Select
                    value={
                      selectedUser
                        ? String(selectedUser)
                        : assignedStatus
                          ? String(assignedStatus.statustypeid)
                          : ""
                    }
                    onValueChange={(value) => setSelectedUser(value)}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue placeholder="Select a status" />
                    </SelectTrigger>
                    <SelectContent>
                      {allowedStatuses.map((s) => (
                        <SelectItem
                          key={s.statustypeid}
                          value={String(s.statustypeid)}
                          disabled={disabledKeys.has(s.statustypeid)}
                        >
                          {s?.statustypename || "Unknown"}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="text-muted-foreground text-sm">
                    <Info className="mr-1 inline" />
                    {hasTransitions
                      ? "Only statuses allowed by the configured workflow are shown."
                      : 'Note: The current status and "Available" status cannot be selected again. If the asset is not assigned to any user, it cannot be set to "Active."'}
                  </p>
                  {hasTransitions && allowedStatuses.length === 0 && (
                    <p className="text-destructive text-sm">
                      No status transitions are configured from the current
                      status. Contact an administrator.
                    </p>
                  )}
                </div>
                <DialogFooter>
                  <Button
                    variant="outline"
                    onClick={() => setIsStatusModalOpen(false)}
                  >
                    Close
                  </Button>
                  <Button
                    disabled={
                      !selectedUser ||
                      (hasTransitions && allowedStatuses.length === 0)
                    }
                    onClick={async () => {
                      await handleStatusUpdate(
                        selectedAsset?.assetid,
                        selectedUser,
                      );
                      setTimeout(() => setSelectedUser(null), 300);
                      setIsStatusModalOpen(false);
                    }}
                  >
                    Update
                  </Button>
                </DialogFooter>
              </>
            );
          })()}
        </DialogContent>
      </Dialog>

      <PrintLabelDialog
        open={isLabelModalOpen}
        onOpenChange={setIsLabelModalOpen}
        assets={
          selectedAsset
            ? [selectedAsset]
            : assetsData.filter((a) => selectedKeys.has(a.assetid))
        }
        manufacturers={manufacturers}
        models={models}
        locations={locations}
        categories={categories}
      />

      <Dialog
        open={isBulkStatusModalOpen}
        onOpenChange={setIsBulkStatusModalOpen}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              Change Status for {selectedKeys.size} selected asset(s)
            </DialogTitle>
          </DialogHeader>
          <div className="py-4">
            <Select value={bulkStatusId} onValueChange={setBulkStatusId}>
              <SelectTrigger>
                <SelectValue placeholder="Select new status" />
              </SelectTrigger>
              <SelectContent>
                {status.map((s) => (
                  <SelectItem key={s.statustypeid} value={s.statustypeid}>
                    {s.statustypename}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setIsBulkStatusModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              disabled={!bulkStatusId || bulkUpdating}
              onClick={handleBulkStatusChange}
            >
              {bulkUpdating ? "Updating..." : "Update Status"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={isBulkLocationModalOpen}
        onOpenChange={setIsBulkLocationModalOpen}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              Change Location for {selectedKeys.size} selected asset(s)
            </DialogTitle>
          </DialogHeader>
          <div className="py-4">
            <Select value={bulkLocationId} onValueChange={setBulkLocationId}>
              <SelectTrigger>
                <SelectValue placeholder="Select new location" />
              </SelectTrigger>
              <SelectContent>
                {locations.map((l) => (
                  <SelectItem key={l.locationid} value={l.locationid}>
                    {l.locationname}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setIsBulkLocationModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              disabled={!bulkLocationId || bulkUpdating}
              onClick={handleBulkLocationChange}
            >
              {bulkUpdating ? "Updating..." : "Update Location"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {requestingAsset && (
        <RequestItemDialog
          entityType="asset"
          entityId={requestingAsset.id}
          entityName={requestingAsset.name}
          open={requestDialogOpen}
          onOpenChange={setRequestDialogOpen}
        />
      )}

      <Dialog open={returnDialogOpen} onOpenChange={setReturnDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Request Return</DialogTitle>
            <DialogDescription>
              Submit a return request for{" "}
              <span className="font-medium">{returningAsset?.name}</span>. An
              admin will confirm collection and complete the return.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setReturnDialogOpen(false)}
            >
              Cancel
            </Button>
            <Button
              onClick={async () => {
                try {
                  const res = await fetch("/api/requests", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      entityType: "asset",
                      entityId: returningAsset?.id,
                      notes: "Return request",
                      status: "return_pending",
                    }),
                  });
                  if (!res.ok) throw new Error();
                  toast.success("Return requested", {
                    description:
                      "An admin will collect the item and confirm the return",
                  });
                  setReturnDialogOpen(false);
                } catch {
                  toast.error("Failed to request return");
                }
              }}
            >
              Submit Return Request
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
