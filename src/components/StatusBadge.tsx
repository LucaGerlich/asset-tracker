"use client";

import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

interface StatusBadgeProps {
  status: string;
  size?: "sm" | "default";
}

type Tone = "green" | "amber" | "gray" | "red" | "blue";

// Neutral pill plus a signal dot (docs/DESIGN.md §2.3).
const statusTone: Record<string, Tone> = {
  active: "green",
  approved: "green",
  completed: "green",
  found: "green",
  compliant: "green",
  pending: "amber",
  processing: "amber",
  in_progress: "amber",
  return_pending: "amber",
  inactive: "gray",
  cancelled: "gray",
  retired: "gray",
  expired: "gray",
  rejected: "red",
  failed: "red",
  overdue: "red",
  missing: "red",
  moved: "amber",
  available: "blue",
  ready: "blue",
  returned: "blue",
};

const toneClass: Record<Tone, string> = {
  green: "dot-green",
  amber: "dot-amber",
  gray: "dot-gray",
  red: "dot-red",
  blue: "dot-blue",
};

function capitalize(str: string): string {
  return str.replace(/_/g, " ").replace(/\b\w/g, (char) => char.toUpperCase());
}

export function StatusBadge({ status, size = "default" }: StatusBadgeProps) {
  const normalizedStatus = status.toLowerCase().trim();
  const tone = statusTone[normalizedStatus];

  return (
    <Badge
      className={cn(tone && toneClass[tone], size === "sm" && "h-4 px-1.5")}
    >
      {capitalize(normalizedStatus)}
    </Badge>
  );
}
