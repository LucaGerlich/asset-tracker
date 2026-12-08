"use client";

import { isSelfRegistrationOpen } from "@/lib/self-registration";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { toast } from "sonner";
import { Loader2, Palette } from "lucide-react";

interface GeneralSettingsTabProps {
  settings: Array<{
    id: string;
    key: string;
    value: string | null;
    type: string;
    description: string | null;
    isEncrypted: boolean;
  }>;
  cloudMode: boolean;
}

export default function GeneralSettingsTab({
  settings,
  cloudMode,
}: GeneralSettingsTabProps) {
  // Same rule as the register route, so saving never changes the state silently.
  const [allowSelfRegistration, setAllowSelfRegistration] = useState(
    isSelfRegistrationOpen(
      settings.find((s) => s.key === "allow_self_registration")?.value,
      cloudMode,
    ),
  );
  const [isSaving, setIsSaving] = useState(false);

  const handleSave = async () => {
    setIsSaving(true);
    try {
      const response = await fetch("/api/admin/settings/general", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ allowSelfRegistration }),
      });

      if (response.ok) {
        toast.success("General settings saved successfully");
      } else {
        toast.error("Failed to save settings");
      }
    } catch (err) {
      console.error("Failed to save settings", err);
      toast.error("Failed to save settings");
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Palette className="h-5 w-5" />
            Security & Access
          </CardTitle>
          <CardDescription>
            Configure security policies and access controls
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="flex items-center justify-between">
            <div className="space-y-0.5">
              <Label className="font-medium">Allow Self Registration</Label>
              <p className="text-muted-foreground text-sm">
                Allow new users to create their own accounts
              </p>
            </div>
            <Switch
              checked={allowSelfRegistration}
              onCheckedChange={setAllowSelfRegistration}
            />
          </div>
        </CardContent>
      </Card>

      <div className="flex justify-end">
        <Button onClick={handleSave} disabled={isSaving}>
          {isSaving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
          Save Settings
        </Button>
      </div>
    </div>
  );
}
