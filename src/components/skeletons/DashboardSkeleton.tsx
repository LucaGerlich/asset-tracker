import { cn } from "@/lib/utils";
import { Skeleton } from "@/components/ui/skeleton";
import { ChartSkeleton } from "./ChartSkeleton";
import { PageHeaderSkeleton } from "./PageHeaderSkeleton";
import { SkeletonRegion } from "./SkeletonRegion";
import { StatCardSkeleton } from "./StatCardSkeleton";

interface DashboardSkeletonProps {
  stats?: number;
  charts?: number;
  header?: boolean;
  region?: boolean;
  className?: string;
}

/** Stat cards row followed by chart cards, as on the dashboard and TCO pages. */
export function DashboardSkeleton({
  stats = 3,
  charts = 2,
  header = true,
  region = true,
  className,
}: DashboardSkeletonProps) {
  const content = (
    <div className={cn("w-full", className)}>
      {header && <PageHeaderSkeleton description />}
      {stats > 0 && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-6 lg:grid-cols-3">
          {Array.from({ length: stats }, (_, index) => (
            <StatCardSkeleton key={index} />
          ))}
        </div>
      )}
      {charts > 0 && (
        <div className="mt-6 grid grid-cols-1 gap-4 sm:gap-6 lg:grid-cols-2">
          {Array.from({ length: charts }, (_, index) => (
            <ChartSkeleton key={index} />
          ))}
        </div>
      )}
      <Skeleton className="mt-6 h-[420px] w-full rounded-lg" />
    </div>
  );

  return region ? <SkeletonRegion>{content}</SkeletonRegion> : content;
}
