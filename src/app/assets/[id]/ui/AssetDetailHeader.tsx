"use client";
import { usePermissions } from "@/hooks/usePermissions";
import { useMemo, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { CalendarPlus } from "lucide-react";
import AssetDetailActions from "./AssetDetailActions";
import ReportProblemButton from "@/components/ReportProblemButton";
import RequestItemDialog from "@/components/RequestItemDialog";

function StatusChip({ name }) {
  const cls = useMemo(() => {
    const n = (name || "").toLowerCase();
    if (n === "active")
      return "bg-secondary text-secondary-foreground dot-blue";
    if (n === "available")
      return "bg-secondary text-secondary-foreground dot-green";
    if (n === "pending")
      return "bg-secondary text-secondary-foreground dot-amber";
    if (n.includes("lost") || n.includes("stolen"))
      return "bg-secondary text-secondary-foreground dot-red";
    return "bg-secondary text-secondary-foreground dot-gray";
  }, [name]);
  if (!name) return null;
  return (
    <span
      className={`inline-flex items-center rounded-full px-2 py-1 text-xs font-medium ${cls}`}
    >
      {name}
    </span>
  );
}

export default function AssetDetailHeader({
  asset,
  statuses,
  users,
  userAssets,
  isAdmin,
  canEdit,
  canCreate,
}) {
  const mayRequest = usePermissions().canRequest();
  const [statusId, setStatusId] = useState(asset.statustypeid || null);
  const [requestOpen, setRequestOpen] = useState(false);
  const statusName = useMemo(
    () => statuses.find((s) => s.statustypeid === statusId)?.statustypename,
    [statuses, statusId],
  );
  const active = useMemo(
    () => statuses.find((s) => s.statustypename?.toLowerCase() === "active"),
    [statuses],
  );
  const isAvailable = statusName?.toLowerCase().includes("available");
  const canRequest =
    !isAdmin && mayRequest && (asset.requestable || isAvailable);

  return (
    <div className="flex items-start justify-between gap-4">
      <div>
        <h1 className="text-title">{asset.assetname}</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          Asset Tag {asset.assettag} • Serial {asset.serialnumber}
        </p>
      </div>
      <div className="flex items-center gap-2">
        <StatusChip name={statusName} />
        <ReportProblemButton
          entityType="asset"
          entityId={asset.assetid}
          entityName={asset.assetname}
        />
        {canRequest && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => setRequestOpen(true)}
          >
            <CalendarPlus className="mr-2 h-4 w-4" />
            Request
          </Button>
        )}
        <RequestItemDialog
          entityType="asset"
          entityId={asset.assetid}
          entityName={asset.assetname}
          open={requestOpen}
          onOpenChange={setRequestOpen}
        />
        {canEdit && (
          <Link
            href={`/assets/${asset.assetid}/edit`}
            className="bg-primary text-primary-foreground rounded-md px-3 py-1.5 text-sm font-medium hover:opacity-90"
          >
            Edit
          </Link>
        )}
        <AssetDetailActions
          asset={asset}
          users={users}
          userAssets={userAssets}
          canAssign={isAdmin}
          canDuplicate={canCreate}
          onAssigned={() => active && setStatusId(active.statustypeid)}
        />
      </div>
    </div>
  );
}
