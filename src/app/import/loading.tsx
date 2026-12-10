import { ListSkeleton } from "@/components/skeletons/ListSkeleton";
import { PageHeaderSkeleton } from "@/components/skeletons/PageHeaderSkeleton";
import { SkeletonRegion } from "@/components/skeletons/SkeletonRegion";

export default function Loading() {
  return (
    <SkeletonRegion>
      <PageHeaderSkeleton description />
      <ListSkeleton region={false} rows={6} />
    </SkeletonRegion>
  );
}
