import { PageHeaderSkeleton } from "@/components/skeletons/PageHeaderSkeleton";
import { SkeletonRegion } from "@/components/skeletons/SkeletonRegion";
import { TableSkeleton } from "@/components/skeletons/TableSkeleton";

interface PageSkeletonProps {
  columns?: number;
  rows?: number;
  filters?: number;
  selectable?: boolean;
  /** Most list pages show only a breadcrumb; set for pages with a title. */
  title?: boolean;
}

/** The most common page: header plus a table. */
export default function PageSkeleton({
  columns = 6,
  rows = 8,
  filters = 0,
  selectable = false,
  title = false,
}: PageSkeletonProps) {
  return (
    <SkeletonRegion>
      <PageHeaderSkeleton title={title} />
      <TableSkeleton
        columns={columns}
        rows={rows}
        filters={filters}
        selectable={selectable}
        region={false}
      />
    </SkeletonRegion>
  );
}
