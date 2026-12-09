import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";

// Badges are neutral pills (docs/DESIGN.md §7). Status variants keep their
// names but show state as a small signal dot (the dot-* utilities), never as
// a coloured fill.
const badgeVariants = cva(
  "inline-flex h-5 items-center gap-1.5 rounded-full px-2 text-xs font-medium whitespace-nowrap",
  {
    variants: {
      variant: {
        default: "bg-secondary text-secondary-foreground",
        secondary: "bg-secondary text-secondary-foreground",
        destructive: "bg-secondary text-secondary-foreground dot-red",
        outline: "shadow-border text-foreground",
        success: "bg-secondary text-secondary-foreground dot-green",
        warning: "bg-secondary text-secondary-foreground dot-amber",
        info: "bg-secondary text-secondary-foreground dot-blue",
        muted: "bg-muted text-muted-foreground",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

export interface BadgeProps
  extends
    React.HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof badgeVariants> {}

const Badge = React.forwardRef<HTMLDivElement, BadgeProps>(
  ({ className, variant, ...props }, ref) => (
    <div
      ref={ref}
      className={cn(badgeVariants({ variant }), className)}
      {...props}
    />
  ),
);
Badge.displayName = "Badge";

export { Badge, badgeVariants };
