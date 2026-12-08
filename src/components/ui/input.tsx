import * as React from "react";

import { cn } from "@/lib/utils";

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {}

const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, type, ...props }, ref) => {
    return (
      <input
        type={type}
        className={cn(
          "bg-card shadow-border placeholder:text-muted-foreground focus-ring-inset flex h-10 w-full rounded-md px-3 py-2 text-sm transition-shadow duration-150 file:border-0 file:bg-transparent file:text-sm file:font-medium hover:shadow-[0_0_0_1px_var(--border-strong)] disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:shadow-[0_0_0_1px_var(--destructive)]",
          className,
        )}
        ref={ref}
        {...props}
      />
    );
  },
);
Input.displayName = "Input";

export { Input };
