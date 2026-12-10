import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { PageHeaderSkeleton } from "./PageHeaderSkeleton";
import { SkeletonRegion, lineWidth } from "./SkeletonRegion";

interface DetailSkeletonProps {
  /** Number of grouped cards under the hero. */
  cards?: number;
  /** Photo block on the left of the hero. */
  photo?: boolean;
  /** Metric tiles in the hero. */
  stats?: number;
  header?: boolean;
  /** Action buttons next to the title. */
  actions?: number;
  region?: boolean;
  className?: string;
}

function DetailCardSkeleton({ index }: { index: number }) {
  return (
    <div className="border-border rounded-lg border p-4">
      <Skeleton className="mb-3 h-4 w-28" />
      <div className="grid grid-cols-1 gap-2">
        {Array.from({ length: 4 }, (_, row) => (
          <div key={row} className="flex justify-between gap-3">
            <Skeleton className="h-3.5 w-20 shrink-0" />
            <Skeleton className={cn("h-3.5", lineWidth(index + row))} />
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Detail page: header with actions, hero (photo, meta line, metric tiles) and
 * a grid of grouped cards, matching DetailPrimitives.
 */
export function DetailSkeleton({
  cards = 3,
  photo = true,
  stats = 4,
  header = true,
  actions = 2,
  region = true,
  className,
}: DetailSkeletonProps) {
  const content = (
    <div className={cn("w-full", className)}>
      {header && <PageHeaderSkeleton actions={actions} description />}
      <div className="shadow-border flex flex-col gap-5 rounded-xl p-5 lg:flex-row">
        {photo && (
          <Skeleton className="h-44 w-full shrink-0 rounded-lg lg:w-60" />
        )}
        <div className="flex min-w-0 flex-1 flex-col justify-between gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <Skeleton className="h-5 w-24 rounded-full" />
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-4 w-20" />
          </div>
          {stats > 0 && (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {Array.from({ length: stats }, (_, index) => (
                <div
                  key={index}
                  className="bg-muted/40 shadow-border flex flex-col gap-1.5 rounded-lg px-3 py-2"
                >
                  <Skeleton className="h-3 w-12" />
                  <Skeleton className="h-4 w-20" />
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
      {cards > 0 && (
        <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-3">
          {Array.from({ length: cards }, (_, index) => (
            <DetailCardSkeleton key={index} index={index} />
          ))}
        </div>
      )}
    </div>
  );

  return region ? <SkeletonRegion>{content}</SkeletonRegion> : content;
}
