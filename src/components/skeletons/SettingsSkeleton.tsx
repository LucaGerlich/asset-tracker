import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { PageHeaderSkeleton } from "./PageHeaderSkeleton";
import { StatCardSkeleton } from "./StatCardSkeleton";
import { TableSkeleton } from "./TableSkeleton";
import { SkeletonRegion, lineWidth } from "./SkeletonRegion";
import { Card } from "@/components/ui/card";

interface SettingsSkeletonProps {
  /** Groups in the left navigation, each with a heading and a few items. */
  groups?: number;
  itemsPerGroup?: number;
  header?: boolean;
  region?: boolean;
  className?: string;
}

/**
 * Settings page: title, a navigation column (a select on small screens) and a
 * card of setting rows, as in the admin settings layout.
 */
export function SettingsSkeleton({
  groups = 3,
  itemsPerGroup = 4,
  header = true,
  region = true,
  className,
}: SettingsSkeletonProps) {
  const content = (
    <div className={cn("w-full", className)}>
      {header && <PageHeaderSkeleton description />}
      <Skeleton className="mb-4 h-10 w-full md:hidden" />
      <div className="flex gap-8">
        <div className="hidden w-56 shrink-0 space-y-6 md:block">
          {Array.from({ length: groups }, (_, group) => (
            <div key={group}>
              <Skeleton className="mx-3 mb-2 h-3 w-16" />
              <div className="space-y-0.5">
                {Array.from({ length: itemsPerGroup }, (_, item) => (
                  <div key={item} className="flex items-center gap-3 px-3 py-2">
                    <Skeleton className="size-4 shrink-0" />
                    <Skeleton className={cn("h-4", lineWidth(group + item))} />
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
        {/* The default tab (Users) opens with three figures and a table. */}
        <div className="min-w-0 flex-1 space-y-6">
          <div className="grid gap-4 sm:grid-cols-3">
            {Array.from({ length: 3 }, (_, index) => (
              <StatCardSkeleton key={index} />
            ))}
          </div>
          <Card className="space-y-4 p-6">
            <div className="space-y-2">
              <Skeleton className="h-5 w-40" />
              <Skeleton className="h-3.5 w-64 max-w-full" />
            </div>
            <Skeleton className="h-10 w-full sm:max-w-sm" />
            <TableSkeleton
              columns={4}
              rows={6}
              toolbar={false}
              region={false}
            />
          </Card>
        </div>
      </div>
    </div>
  );

  return region ? <SkeletonRegion>{content}</SkeletonRegion> : content;
}
