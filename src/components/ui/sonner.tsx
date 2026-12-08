"use client";

import type { CSSProperties } from "react";
import { useTheme } from "next-themes";
import { Toaster as Sonner, type ToasterProps } from "sonner";

// Toasts stay neutral (docs/DESIGN.md §2.3): popover surface and shadow ring,
// with the signal colour only on the icon. No coloured fills (richColors).
const surface = {
  "--normal-bg": "var(--popover)",
  "--normal-text": "var(--popover-foreground)",
  "--normal-border": "var(--border)",
} as CSSProperties;

export function Toaster(props: ToasterProps) {
  const { resolvedTheme } = useTheme();

  return (
    <Sonner
      theme={resolvedTheme === "dark" ? "dark" : "light"}
      style={surface}
      toastOptions={{
        classNames: {
          toast: "rounded-xl! shadow-popover! border-0! font-sans",
          description: "text-muted-foreground!",
          success: "[&_[data-icon]]:text-signal-green",
          error: "[&_[data-icon]]:text-signal-red",
          warning: "[&_[data-icon]]:text-signal-amber",
          info: "[&_[data-icon]]:text-signal-blue",
        },
      }}
      {...props}
    />
  );
}
