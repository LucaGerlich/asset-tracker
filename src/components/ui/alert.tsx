"use client";

import * as React from "react";

import { cn } from "@/lib/utils";

// Alerts stay neutral (docs/DESIGN.md §7): the signal colour appears only as a
// 2px left edge and on the icon; text stays in the foreground colour.
const alertVariants = {
  default: "shadow-border",
  destructive:
    "shadow-[inset_2px_0_0_var(--signal-red),0_0_0_1px_var(--border)] [&>svg]:text-signal-red",
  warning:
    "shadow-[inset_2px_0_0_var(--signal-amber),0_0_0_1px_var(--border)] [&>svg]:text-signal-amber",
  info: "shadow-[inset_2px_0_0_var(--signal-blue),0_0_0_1px_var(--border)] [&>svg]:text-signal-blue",
  success:
    "shadow-[inset_2px_0_0_var(--signal-green),0_0_0_1px_var(--border)] [&>svg]:text-signal-green",
} as const;

function Alert({
  className,
  variant = "default",
  ...props
}: React.ComponentProps<"div"> & {
  variant?: keyof typeof alertVariants;
}) {
  return (
    <div
      data-slot="alert"
      role="alert"
      className={cn(
        "bg-card text-card-foreground [&>svg]:text-muted-foreground relative grid w-full grid-cols-[0_1fr] items-start gap-y-0.5 rounded-md px-4 py-3 text-sm has-[>svg]:grid-cols-[calc(var(--spacing)*4)_1fr] has-[>svg]:gap-x-3 [&>:not(svg)]:col-start-2 [&>svg]:size-4 [&>svg]:translate-y-0.5",
        alertVariants[variant],
        className,
      )}
      {...props}
    />
  );
}

function AlertTitle({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-title"
      className={cn("col-start-2 line-clamp-1 min-h-4 font-medium", className)}
      {...props}
    />
  );
}

function AlertDescription({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-description"
      className={cn(
        "text-muted-foreground col-start-2 grid justify-items-start gap-1 text-sm [&_p]:leading-relaxed",
        className,
      )}
      {...props}
    />
  );
}

export { Alert, AlertTitle, AlertDescription };
