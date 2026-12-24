"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import jsQR from "jsqr";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { StatusBadge } from "@/components/StatusBadge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Camera, CheckCircle2, Loader2, Search, XCircle } from "lucide-react";
import { toast } from "sonner";
import { Alert } from "@/components/ui/alert";

interface ScanEntry {
  id: string;
  /** Null once the asset was deleted; name and tag stay on the entry. */
  assetId: string | null;
  status: string;
  auditedAt: string | null;
  assetName: string;
  assetTag: string;
}

/** Why nothing can be recorded for an item whose asset is gone. */
const deletedNote = (entry: ScanEntry) =>
  entry.status === "unscanned"
    ? "Asset deleted, counts as missing"
    : "Asset deleted";

interface AuditScanProps {
  campaignId: string;
  campaignName: string;
  entries: ScanEntry[];
  locations: { locationid: string; locationname: string | null }[];
}

export default function AuditScanClient({
  campaignId,
  campaignName,
  entries: initialEntries,
  locations,
}: AuditScanProps) {
  const router = useRouter();

  // Entry state (mutated locally as scans happen)
  const [entries, setEntries] = useState(initialEntries);
  // The item asked about in the "moved" dialog, and where it was found.
  const [moving, setMoving] = useState<ScanEntry | null>(null);
  const [foundAt, setFoundAt] = useState("");
  // Separate from `moving`, so the dialog keeps its title while it fades out.
  const [movingOpen, setMovingOpen] = useState(false);

  // Camera state
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const animFrameRef = useRef<number | null>(null);
  const [scanning, setScanning] = useState(false);
  const [cameraPermission, setCameraPermission] = useState<
    "prompt" | "granted" | "denied"
  >("prompt");

  // Scan-in-flight guard to prevent duplicate scans
  const scanningAssetRef = useRef<Set<string>>(new Set());

  // Manual entry state
  const [manualTag, setManualTag] = useState("");
  const [manualLoading, setManualLoading] = useState(false);

  // Progress calculations
  const total = entries.length;
  const scannedCount = entries.filter((e) => e.status !== "unscanned").length;
  const progressPercent =
    total > 0 ? Math.round((scannedCount / total) * 100) : 0;
  const remaining = entries.filter((e) => e.status === "unscanned");
  const scanned = entries
    .filter((e) => e.status !== "unscanned")
    .sort((a, b) => (b.auditedAt ?? "").localeCompare(a.auditedAt ?? ""));

  useEffect(() => {
    return () => {
      stopCamera();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const requestCamera = useCallback(async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment" },
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
      }
      setCameraPermission("granted");
      toast.success("Camera access granted");
    } catch (err) {
      console.error("Camera access denied", err);
      setCameraPermission("denied");
      toast.error("Camera access denied. Please allow camera permissions.");
    }
  }, []);

  const stopCamera = useCallback(() => {
    setScanning(false);

    if (animFrameRef.current) {
      cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
    }

    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }

    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  // Record the result for one asset
  const record = useCallback(
    async (assetId: string, status: string, locationId?: string) => {
      // Prevent duplicate concurrent scans for same asset
      if (scanningAssetRef.current.has(assetId)) return;
      scanningAssetRef.current.add(assetId);

      try {
        const res = await fetch(`/api/audits/${campaignId}/scan`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ assetId, status, locationId }),
        });

        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error || "Scan failed");
        }

        const assetName =
          entries.find((e) => e.assetId === assetId)?.assetName ||
          "Unknown asset";

        setEntries((prev) =>
          prev.map((e) =>
            e.assetId === assetId
              ? { ...e, status, auditedAt: new Date().toISOString() }
              : e,
          ),
        );

        toast.success(
          status === "found"
            ? `Scanned: ${assetName}`
            : `Marked as ${status}: ${assetName}`,
        );
      } catch (err) {
        toast.error((err as Error).message || "Failed to scan asset");
      } finally {
        scanningAssetRef.current.delete(assetId);
      }
    },
    [campaignId, entries],
  );

  // A scanned or typed tag says the asset is here
  const submitScan = useCallback(
    async (assetId: string) => {
      const entry = entries.find((e) => e.assetId === assetId);
      if (entry?.status === "found" || entry?.status === "moved") {
        toast.info(`${entry.assetName} already scanned`);
        return;
      }
      await record(assetId, "found");
    },
    [entries, record],
  );

  const confirmMoved = useCallback(async () => {
    if (!moving?.assetId || !foundAt) return;
    setMovingOpen(false);
    await record(moving.assetId, "moved", foundAt);
  }, [moving, foundAt, record]);

  const extractAssetId = useCallback((rawValue: string): string | null => {
    try {
      const url = new URL(rawValue);
      const pathMatch = url.pathname.match(/\/assets\/(.+)/);
      if (pathMatch) return pathMatch[1];
    } catch {
      // Not a URL -- ignore
    }
    return null;
  }, []);

  const handleDetectedValue = useCallback(
    async (rawValue: string) => {
      const assetId = extractAssetId(rawValue);
      if (!assetId) return;

      await submitScan(assetId);
    },
    [extractAssetId, submitScan],
  );

  // jsQR frame scanning loop
  const detectQR = useCallback(() => {
    const canvas = canvasRef.current;
    const video = videoRef.current;
    if (!canvas || !video) return;

    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return;

    let stopped = false;
    // Cooldown: after a successful detection, wait before detecting again
    let lastDetectedValue = "";
    let lastDetectedTime = 0;

    const scan = async () => {
      if (stopped || !streamRef.current) return;

      if (video.readyState < 2) {
        animFrameRef.current = requestAnimationFrame(scan);
        return;
      }

      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const code = jsQR(imageData.data, imageData.width, imageData.height, {
        inversionAttempts: "dontInvert",
      });

      if (code && code.data) {
        const now = Date.now();
        // Debounce: skip if same code detected within 3 seconds
        if (code.data !== lastDetectedValue || now - lastDetectedTime > 3000) {
          lastDetectedValue = code.data;
          lastDetectedTime = now;
          await handleDetectedValue(code.data);
        }
      }

      // Continue scanning -- don't stop after one scan
      animFrameRef.current = requestAnimationFrame(scan);
    };

    scan();

    return () => {
      stopped = true;
    };
  }, [handleDetectedValue]);

  const startScanning = useCallback(async () => {
    if (!streamRef.current) {
      await requestCamera();
    }
    if (!streamRef.current) return;

    setScanning(true);
    detectQR();
  }, [requestCamera, detectQR]);

  const toggleScanning = useCallback(() => {
    if (scanning) {
      if (animFrameRef.current) {
        cancelAnimationFrame(animFrameRef.current);
        animFrameRef.current = null;
      }
      setScanning(false);
    } else {
      startScanning();
    }
  }, [scanning, startScanning]);

  // Manual tag entry
  const handleManualEntry = useCallback(async () => {
    const tag = manualTag.trim();
    if (!tag) return;

    setManualLoading(true);

    // Find matching entry by asset tag, one whose asset still exists first
    const matches = entries.filter(
      (e) => e.assetTag.toLowerCase() === tag.toLowerCase(),
    );
    const matchedEntry = matches.find((e) => e.assetId) ?? matches[0];

    if (!matchedEntry?.assetId) {
      toast.error(
        matchedEntry
          ? `${matchedEntry.assetTag}: ${deletedNote(matchedEntry)}`
          : `No asset with tag "${tag}" found in this audit`,
      );
      setManualLoading(false);
      return;
    }

    await submitScan(matchedEntry.assetId);
    setManualTag("");
    setManualLoading(false);
  }, [manualTag, entries, submitScan]);

  // What else a person can say about an item than "here it is"
  const itemActions = (entry: ScanEntry) => {
    const { assetId } = entry;
    if (!assetId) {
      return (
        <span className="text-muted-foreground shrink-0 text-xs">
          {deletedNote(entry)}
        </span>
      );
    }
    return (
      <div className="flex shrink-0 gap-1">
        {entry.status !== "moved" && (
          <Button
            variant="outline"
            size="sm"
            aria-label={`Moved: ${entry.assetName}`}
            onClick={() => {
              setFoundAt("");
              setMoving(entry);
              setMovingOpen(true);
            }}
          >
            Moved
          </Button>
        )}
        {entry.status !== "missing" && (
          <Button
            variant="outline"
            size="sm"
            aria-label={`Missing: ${entry.assetName}`}
            onClick={() => record(assetId, "missing")}
          >
            Missing
          </Button>
        )}
      </div>
    );
  };

  const handleFinish = useCallback(() => {
    stopCamera();
    router.push(`/audits/${campaignId}`);
  }, [stopCamera, router, campaignId]);

  return (
    <div className="flex flex-col gap-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-title">Audit Scan</h1>
          <p className="text-muted-foreground mt-1 text-sm">{campaignName}</p>
        </div>
        <Button variant="outline" onClick={handleFinish}>
          Finish
        </Button>
      </div>

      {/* Progress */}
      <Card>
        <CardContent className="p-4">
          <div className="flex items-center justify-between text-sm">
            <span className="font-medium">
              {scannedCount} of {total} scanned
            </span>
            <span className="text-muted-foreground">{progressPercent}%</span>
          </div>
          <div className="bg-muted mt-2 h-3 overflow-hidden rounded-full">
            <div
              className="bg-primary h-full rounded-full transition-all duration-300"
              style={{ width: `${progressPercent}%` }}
            />
          </div>
        </CardContent>
      </Card>

      {/* Camera feed */}
      <Card>
        <CardContent className="flex flex-col items-center gap-4 p-6">
          {/* Hidden canvas for jsQR frame processing */}
          <canvas ref={canvasRef} className="hidden" aria-hidden="true" />

          {cameraPermission === "prompt" && (
            <div className="flex flex-col items-center gap-4 py-8">
              <Camera className="text-muted-foreground h-12 w-12" />
              <p className="text-muted-foreground max-w-sm text-center text-sm">
                Camera access is required to scan asset QR codes. Click the
                button below to grant permission.
              </p>
              <Button onClick={requestCamera}>
                <Camera className="mr-2 h-4 w-4" />
                Allow Camera Access
              </Button>
            </div>
          )}

          {cameraPermission === "denied" && (
            <Alert variant="destructive">
              <p className="mb-1 font-medium">Camera access denied</p>
              <p>
                Please enable camera permissions in your browser settings and
                reload the page. You can still use manual entry below.
              </p>
            </Alert>
          )}

          {cameraPermission === "granted" && (
            <>
              <div className="relative w-full max-w-lg overflow-hidden rounded-lg bg-black">
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  className="aspect-video w-full object-cover"
                  aria-label="Camera feed for scanning asset QR codes"
                />
                {scanning && (
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                    <div className="h-48 w-48 rounded-lg border-2 border-white/50" />
                  </div>
                )}
              </div>

              <Button
                onClick={toggleScanning}
                variant={scanning ? "destructive" : "default"}
              >
                <Camera className="mr-2 h-4 w-4" />
                {scanning ? "Pause Scanning" : "Start Scanning"}
              </Button>
            </>
          )}
        </CardContent>
      </Card>

      {/* Manual entry fallback */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Manual Entry</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-muted-foreground mb-3 text-sm">
            Enter an asset tag manually if the QR code is damaged or unreadable.
          </p>
          <div className="flex gap-2">
            <div className="relative flex-1">
              <Search className="text-muted-foreground absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2" />
              <Input
                placeholder="Enter asset tag..."
                value={manualTag}
                onChange={(e) => setManualTag(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleManualEntry();
                }}
                className="pl-10"
              />
            </div>
            <Button
              onClick={handleManualEntry}
              disabled={!manualTag.trim() || manualLoading}
            >
              {manualLoading ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <CheckCircle2 className="mr-2 h-4 w-4" />
              )}
              Mark Found
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Scanned items, newest first */}
      {scanned.length > 0 && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">
              Scanned ({scanned.length})
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="max-h-[300px] space-y-2 overflow-y-auto">
              {scanned.map((entry) => (
                <div
                  key={entry.id}
                  className="shadow-border flex flex-col gap-2 rounded-lg p-3 sm:flex-row sm:items-center"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">
                      {entry.assetName}
                    </p>
                    <p className="text-muted-foreground truncate font-mono text-xs">
                      {entry.assetTag}
                    </p>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <StatusBadge status={entry.status} />
                    {itemActions(entry)}
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Unscanned items */}
      {remaining.length > 0 && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <XCircle className="text-signal-amber h-4 w-4" />
              Remaining ({remaining.length})
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="max-h-[300px] space-y-1 overflow-y-auto">
              {remaining.map((entry) => (
                <div
                  key={entry.id}
                  className="text-muted-foreground flex flex-col gap-1 py-1 text-sm sm:flex-row sm:items-center sm:gap-2"
                >
                  <div className="flex min-w-0 flex-1 flex-col sm:flex-row sm:items-center sm:gap-2">
                    <span className="min-w-0 flex-1 truncate">
                      {entry.assetName}
                    </span>
                    <span className="shrink-0 font-mono text-xs">
                      {entry.assetTag}
                    </span>
                  </div>
                  {itemActions(entry)}
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      <Dialog open={movingOpen} onOpenChange={setMovingOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Moved: {moving?.assetName}</DialogTitle>
            <DialogDescription>Where did you find this item?</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="found-at">Found at</Label>
            <Select value={foundAt} onValueChange={setFoundAt}>
              <SelectTrigger id="found-at">
                <SelectValue placeholder="Select a location" />
              </SelectTrigger>
              <SelectContent>
                {locations.map((location) => (
                  <SelectItem
                    key={location.locationid}
                    value={location.locationid}
                  >
                    {location.locationname ?? "Unnamed location"}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setMovingOpen(false)}>
              Cancel
            </Button>
            <Button onClick={confirmMoved} disabled={!foundAt}>
              Mark as moved
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
