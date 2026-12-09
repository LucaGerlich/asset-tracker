import { cn } from "@/lib/utils";

interface SkeletonRegionProps {
  className?: string;
  children: React.ReactNode;
}

/**
 * Wraps a skeleton so assistive technology reports a busy region with a
 * single "Loading" label. The fade-in keeps fast loads from flashing.
 */
export function SkeletonRegion({ className, children }: SkeletonRegionProps) {
  return (
    <div
      aria-busy="true"
      className={cn(
        "animate-in fade-in fill-mode-both duration-200 motion-reduce:animate-none",
        className,
      )}
    >
      <span className="sr-only">Loading</span>
      {children}
    </div>
  );
}

/** Text-line widths, cycled so placeholder lines do not look like a grid. */
export const LINE_WIDTHS = [
  "w-3/4",
  "w-1/2",
  "w-2/3",
  "w-5/6",
  "w-1/3",
  "w-3/5",
] as const;

export function lineWidth(index: number): string {
  return LINE_WIDTHS[index % LINE_WIDTHS.length];
}
