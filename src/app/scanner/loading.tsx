import { ChartSkeleton } from "@/components/skeletons/ChartSkeleton";
import { PageHeaderSkeleton } from "@/components/skeletons/PageHeaderSkeleton";
import { SkeletonRegion } from "@/components/skeletons/SkeletonRegion";

export default function Loading() {
  return (
    <SkeletonRegion>
      <PageHeaderSkeleton description />
      <ChartSkeleton plotClassName="h-96" />
    </SkeletonRegion>
  );
}
