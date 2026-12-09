import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { PageHeaderSkeleton } from "./PageHeaderSkeleton";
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
        <Card className="min-w-0 flex-1 space-y-6 p-6">
          <div className="space-y-2">
            <Skeleton className="h-5 w-40" />
            <Skeleton className="h-3.5 w-72 max-w-full" />
          </div>
          {Array.from({ length: 4 }, (_, row) => (
            <div key={row} className="space-y-2">
              <Skeleton className={cn("h-3.5", lineWidth(row))} />
              <Skeleton className="h-10 w-full" />
            </div>
          ))}
          <Skeleton className="h-10 w-28" />
        </Card>
      </div>
    </div>
  );

  return region ? <SkeletonRegion>{content}</SkeletonRegion> : content;
}
