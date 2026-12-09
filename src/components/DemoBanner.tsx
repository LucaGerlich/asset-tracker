"use client";

/**
 * Demo Banner Component
 * Displays a banner indicating this is a demo environment
 * Only shown when DEMO_MODE environment variable is set to "true"
 */

import { useState } from "react";
import { X, Info } from "lucide-react";

interface DemoBannerProps {
  isDemo?: boolean;
}

export default function DemoBanner({ isDemo }: DemoBannerProps) {
  const [dismissed, setDismissed] = useState(false);

  // Don't render if not in demo mode or banner was dismissed
  if (!isDemo || dismissed) {
    return null;
  }

  return (
    <div className="bg-card text-foreground border-b px-4 py-2 text-sm">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-4">
        <div className="flex flex-1 items-center gap-2">
          <Info className="text-signal-amber size-4 shrink-0" />
          <p className="flex-1">
            <strong>Demo Mode</strong> — This is a demonstration environment.
            Data may be reset at any time.
            <span className="hidden sm:inline">
              {" "}
              Login:{" "}
              <code className="bg-muted rounded-sm px-1 font-mono text-xs">
                demo_admin
              </code>{" "}
              /{" "}
              <code className="bg-muted rounded-sm px-1 font-mono text-xs">
                demo123
              </code>
            </span>
          </p>
        </div>
        <button
          onClick={() => setDismissed(true)}
          className="focus-ring text-muted-foreground hover:bg-accent hover:text-foreground shrink-0 rounded-md p-1 transition-colors duration-150"
          aria-label="Dismiss demo banner"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
