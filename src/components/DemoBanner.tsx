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
    <div className="bg-amber-500 px-4 py-2 text-sm text-amber-950 dark:bg-amber-600 dark:text-amber-50">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-4">
        <div className="flex flex-1 items-center gap-2">
          <Info className="h-4 w-4 flex-shrink-0" />
          <p className="flex-1">
            <strong>Demo Mode</strong> — This is a demonstration environment.
            Data may be reset at any time.
            <span className="hidden sm:inline">
              {" "}
              Login:{" "}
              <code className="rounded bg-amber-400/50 px-1 text-xs dark:bg-amber-700/50">
                demo_admin
              </code>{" "}
              /{" "}
              <code className="rounded bg-amber-400/50 px-1 text-xs dark:bg-amber-700/50">
                demo123
              </code>
            </span>
          </p>
        </div>
        <button
          onClick={() => setDismissed(true)}
          className="flex-shrink-0 rounded p-1 transition-colors hover:bg-amber-400/50 dark:hover:bg-amber-700/50"
          aria-label="Dismiss demo banner"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
