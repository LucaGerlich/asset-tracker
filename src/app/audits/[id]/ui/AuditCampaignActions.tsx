"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Camera } from "lucide-react";
import { toast } from "sonner";
import { useConfirm } from "@/components/ConfirmDialog";

export default function AuditCampaignActions({
  campaignId,
  status,
  canEdit,
  canScan,
}: {
  campaignId: string;
  status: string;
  canEdit: boolean;
  canScan: boolean;
}) {
  const confirmAction = useConfirm();
  const router = useRouter();
  const [loading, setLoading] = useState(false);

  async function handleActivate() {
    setLoading(true);
    try {
      const res = await fetch(`/api/audits/${campaignId}/activate`, {
        method: "POST",
      });
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || "Failed to activate");
      }
      const data = await res.json();
      toast.success(`Campaign activated with ${data.assetsCount} assets`);
      router.refresh();
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function handleComplete() {
    if (
      !(await confirmAction({
        title: "Complete this audit campaign?",
        confirmLabel: "Complete",
        variant: "default",
      }))
    )
      return;
    setLoading(true);
    try {
      const res = await fetch(`/api/audits/${campaignId}/complete`, {
        method: "POST",
      });
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || "Failed to complete");
      }
      toast.success("Campaign completed");
      router.refresh();
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex gap-2">
      {canEdit && status === "draft" && (
        <Button onClick={handleActivate} disabled={loading}>
          {loading ? "..." : "Activate"}
        </Button>
      )}
      {status === "active" && (
        <>
          {canScan && (
            <Button asChild>
              <Link href={`/audits/${campaignId}/scan`}>
                <Camera className="mr-2 h-4 w-4" />
                Start Scan
              </Link>
            </Button>
          )}
          {canEdit && (
            <Button
              onClick={handleComplete}
              disabled={loading}
              variant="outline"
            >
              {loading ? "..." : "Complete"}
            </Button>
          )}
        </>
      )}
    </div>
  );
}
