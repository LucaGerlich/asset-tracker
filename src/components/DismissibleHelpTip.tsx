"use client";

import { useState, useEffect } from "react";
import { Info, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/alert";

interface DismissibleHelpTipProps {
  id: string;
  children: React.ReactNode;
}

export default function DismissibleHelpTip({
  id,
  children,
}: DismissibleHelpTipProps) {
  const [dismissed, setDismissed] = useState(true); // hidden by default until loaded
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    fetch("/api/user/preferences")
      .then((res) => res.json())
      .then((prefs) => {
        const dismissedIds: string[] = prefs.helpDismissed || [];
        setDismissed(dismissedIds.includes(id));
      })
      .catch(() => {
        setDismissed(false);
      })
      .finally(() => setLoaded(true));
  }, [id]);

  const handleDismiss = async () => {
    setDismissed(true);
    try {
      const res = await fetch("/api/user/preferences");
      const prefs = await res.json();
      const current: string[] = prefs.helpDismissed || [];
      if (!current.includes(id)) {
        await fetch("/api/user/preferences", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ helpDismissed: [...current, id] }),
        });
      }
    } catch {
      // Non-critical
    }
  };

  if (!loaded || dismissed) return null;

  return (
    <Alert variant="info" className="mb-4">
      <Info />
      <div className="flex items-start gap-3">
        <div className="text-foreground flex-1 text-sm">{children}</div>
        <Button
          variant="ghost"
          size="sm"
          className="size-6 shrink-0 p-0"
          onClick={handleDismiss}
          aria-label="Dismiss tip"
        >
          <X className="size-3.5" />
        </Button>
      </div>
    </Alert>
  );
}
