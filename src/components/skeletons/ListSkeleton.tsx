import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { SkeletonRegion, lineWidth } from "./SkeletonRegion";

interface ListSkeletonProps {
  rows?: number;
  /** Round avatar or icon at the start of each row. */
  leading?: boolean;
  /** Second, shorter line under the first. */
  secondary?: boolean;
  /** Trailing control (button or badge) at the end of each row. */
  trailing?: boolean;
  /** Draw the rows inside one card, as panels and settings sections do. */
  card?: boolean;
  region?: boolean;
  className?: string;
}

/** Stacked rows for panels, menus and cards inside a page or tab. */
export function ListSkeleton({
  rows = 5,
  leading = false,
  secondary = true,
  trailing = true,
  card = true,
  region = true,
  className,
}: ListSkeletonProps) {
  const content = (
    <div
      className={cn(
        card && "bg-card shadow-raised rounded-xl",
        "divide-border divide-y",
        className,
      )}
    >
      {Array.from({ length: rows }, (_, row) => (
        <div key={row} className="flex items-center gap-3 px-4 py-3">
          {leading && <Skeleton className="size-8 shrink-0 rounded-full" />}
          <div className="min-w-0 flex-1 space-y-1.5">
            <Skeleton className={cn("h-4", lineWidth(row))} />
            {secondary && (
              <Skeleton className={cn("h-3", lineWidth(row + 3), "max-w-xs")} />
            )}
          </div>
          {trailing && <Skeleton className="h-8 w-20 shrink-0" />}
        </div>
      ))}
    </div>
  );

  return region ? <SkeletonRegion>{content}</SkeletonRegion> : content;
}
