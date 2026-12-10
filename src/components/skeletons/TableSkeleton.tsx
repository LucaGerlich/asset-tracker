import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { SkeletonRegion, lineWidth } from "./SkeletonRegion";

interface TableSkeletonProps {
  /** Visible column count of the real table. */
  columns?: number;
  rows?: number;
  /** Search box and action buttons above the table. */
  toolbar?: boolean;
  /** Number of filter selects in the filter row (0 hides the row). */
  filters?: number;
  /** Leading checkbox column, as in the asset table. */
  selectable?: boolean;
  /** Wrap in a busy region. Turn off when a parent already provides one. */
  region?: boolean;
  className?: string;
}

/**
 * Toolbar, filter row and a table with the real header height (h-10), cell
 * padding and row separators. Below `lg` the real tables switch to cards, so
 * does the skeleton.
 */
export function TableSkeleton({
  columns = 5,
  rows = 8,
  toolbar = true,
  filters = 0,
  selectable = false,
  region = true,
  className,
}: TableSkeletonProps) {
  const content = (
    <div className={cn("w-full space-y-4", className)}>
      {toolbar && (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <Skeleton className="h-10 w-full sm:max-w-[44%] sm:flex-1" />
            <div className="flex flex-wrap gap-2 sm:gap-3">
              <Skeleton className="h-10 w-32" />
              <Skeleton className="h-10 w-24" />
            </div>
          </div>
          {filters > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              {Array.from({ length: filters }, (_, index) => (
                <Skeleton key={index} className="h-8 w-36" />
              ))}
            </div>
          )}
          <div className="flex items-center justify-between">
            <Skeleton className="h-4 w-32" />
            <div className="flex items-center gap-2">
              <Skeleton className="h-4 w-24" />
              <Skeleton className="h-10 w-20" />
            </div>
          </div>
        </div>
      )}

      <div className="block space-y-3 lg:hidden">
        {Array.from({ length: Math.min(rows, 5) }, (_, row) => (
          <div key={row} className="shadow-border space-y-3 rounded-md p-4">
            <div className="flex items-start justify-between gap-3">
              <Skeleton className={cn("h-4", lineWidth(row))} />
              <Skeleton className="h-5 w-16 rounded-full" />
            </div>
            <Skeleton className="h-3.5 w-1/2" />
            <Skeleton className="h-3.5 w-2/3" />
          </div>
        ))}
      </div>

      <div className="shadow-border hidden w-full overflow-hidden rounded-md lg:block">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b">
              {selectable && (
                <th className="h-10 w-12 px-4">
                  <Skeleton className="size-4" />
                </th>
              )}
              {Array.from({ length: columns }, (_, column) => (
                <th key={column} className="h-10 px-4 text-left">
                  <Skeleton
                    className={cn("h-3 max-w-24", lineWidth(column + 1))}
                  />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: rows }, (_, row) => (
              <tr key={row} className="border-b last:border-0">
                {selectable && (
                  <td className="w-12 px-4 py-3.5">
                    <Skeleton className="size-4" />
                  </td>
                )}
                {Array.from({ length: columns }, (_, column) => (
                  <td key={column} className="px-4 py-3.5">
                    <div className="flex h-5 items-center">
                      <Skeleton
                        className={cn("h-3.5", lineWidth(row * 2 + column))}
                      />
                    </div>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="flex items-center justify-between px-2 py-2">
        <Skeleton className="h-4 w-32" />
        <div className="flex items-center gap-2">
          <Skeleton className="h-8 w-20" />
          <Skeleton className="h-4 w-24" />
          <Skeleton className="h-8 w-16" />
        </div>
      </div>
    </div>
  );

  return region ? <SkeletonRegion>{content}</SkeletonRegion> : content;
}
