"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { toast } from "sonner";
import { Loader2, Timer } from "lucide-react";

const MAX_MINUTES = 1440;

export default function SessionSettingsTab() {
  const [minutes, setMinutes] = useState("0");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    fetch("/api/admin/settings/auto-logout")
      .then(async (res) => {
        if (!res.ok) throw new Error("load failed");
        const data = (await res.json()) as { autoLogoutMinutes: number };
        setMinutes(String(data.autoLogoutMinutes));
      })
      .catch(() => toast.error("Failed to load the session settings"))
      .finally(() => setLoading(false));
  }, []);

  const parsed = Number(minutes);
  const valid =
    minutes.trim() !== "" &&
    Number.isInteger(parsed) &&
    parsed >= 0 &&
    parsed <= MAX_MINUTES;

  const save = async () => {
    if (!valid) return;
    setSaving(true);
    try {
      const res = await fetch("/api/admin/settings/auto-logout", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ autoLogoutMinutes: parsed }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(data?.error || "Failed to save");
      }
      toast.success("Session settings saved");
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Failed to save the setting",
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Timer className="h-5 w-5" />
          Session
        </CardTitle>
        <CardDescription>
          Sign out users of this organization after a period of inactivity
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="max-w-xs space-y-2">
          <Label htmlFor="autoLogoutMinutes">Auto Logout (minutes)</Label>
          <Input
            id="autoLogoutMinutes"
            type="number"
            inputMode="numeric"
            min={0}
            max={MAX_MINUTES}
            step={1}
            value={minutes}
            disabled={loading}
            onChange={(e) => setMinutes(e.target.value)}
          />
          <p className="text-muted-foreground text-sm">
            Sign out users of this organization after this many minutes without
            activity in the browser. 0 turns it off.
          </p>
          {!valid && !loading && (
            <p className="text-destructive text-sm">
              Enter a whole number from 0 to {MAX_MINUTES}.
            </p>
          )}
        </div>
        <Button onClick={save} disabled={loading || saving || !valid}>
          {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
          Save
        </Button>
      </CardContent>
    </Card>
  );
}
