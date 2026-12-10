import { Skeleton } from "@/components/ui/skeleton";

interface PageHeaderSkeletonProps {
  /** Number of action buttons on the right of the title. */
  actions?: number;
  /** Show the muted line under the title. */
  description?: boolean;
  /** List pages show only the breadcrumb above their toolbar. */
  title?: boolean;
}

/**
 * Breadcrumb, title and optional actions, with the heights of the real
 * breadcrumb (text-sm) and `text-title` rows.
 */
export function PageHeaderSkeleton({
  actions = 0,
  description = false,
  title = true,
}: PageHeaderSkeletonProps) {
  return (
    <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0">
        <div className="flex h-5 items-center">
          <Skeleton className="h-3.5 w-40" />
        </div>
        {title && (
          <div className="mt-1 flex h-8 items-center">
            <Skeleton className="h-6 w-56" />
          </div>
        )}
        {description && (
          <div className="mt-1 flex h-5 items-center">
            <Skeleton className="h-3.5 w-72 max-w-full" />
          </div>
        )}
      </div>
      {actions > 0 && (
        <div className="flex items-center gap-2">
          {Array.from({ length: actions }, (_, index) => (
            <Skeleton key={index} className="h-10 w-28" />
          ))}
        </div>
      )}
    </div>
  );
}
