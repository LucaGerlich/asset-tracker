import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";

// Badges are neutral pills (docs/DESIGN.md §7). Status variants keep their
// names but show state as a small signal dot, never as a coloured fill.
const badgeVariants = cva(
  "inline-flex h-5 items-center gap-1.5 rounded-full px-2 text-xs font-medium whitespace-nowrap",
  {
    variants: {
      variant: {
        default: "bg-secondary text-secondary-foreground",
        secondary: "bg-secondary text-secondary-foreground",
        destructive: "bg-secondary text-secondary-foreground",
        outline: "shadow-border text-foreground",
        success: "bg-secondary text-secondary-foreground",
        warning: "bg-secondary text-secondary-foreground",
        info: "bg-secondary text-secondary-foreground",
        muted: "bg-muted text-muted-foreground",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

const dotColor: Partial<
  Record<NonNullable<VariantProps<typeof badgeVariants>["variant"]>, string>
> = {
  success: "bg-signal-green",
  warning: "bg-signal-amber",
  info: "bg-signal-blue",
  destructive: "bg-signal-red",
};

export interface BadgeProps
  extends
    React.HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof badgeVariants> {}

const Badge = React.forwardRef<HTMLDivElement, BadgeProps>(
  ({ className, variant, children, ...props }, ref) => {
    const dot = variant ? dotColor[variant] : undefined;
    return (
      <div
        ref={ref}
        className={cn(badgeVariants({ variant }), className)}
        {...props}
      >
        {dot && (
          <span
            aria-hidden="true"
            className={cn("size-1.5 shrink-0 rounded-full", dot)}
          />
        )}
        {children}
      </div>
    );
  },
);
Badge.displayName = "Badge";

export { Badge, badgeVariants };
