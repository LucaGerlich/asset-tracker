import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { PageHeaderSkeleton } from "./PageHeaderSkeleton";
import { SkeletonRegion, lineWidth } from "./SkeletonRegion";

interface FormFieldsSkeletonProps {
  fields: number;
}

function FormFieldsSkeleton({ fields }: FormFieldsSkeletonProps) {
  return (
    <div className="grid grid-cols-1 gap-3">
      {Array.from({ length: fields }, (_, index) => (
        <div key={index} className="space-y-2">
          <Skeleton className={cn("h-3.5", lineWidth(index), "max-w-32")} />
          <Skeleton className="h-10 w-full" />
        </div>
      ))}
    </div>
  );
}

interface FormSkeletonProps {
  /** Number of field cards (1 for lookup forms, 3 for entity forms). */
  cards?: number;
  fieldsPerCard?: number;
  /** Include the page header (breadcrumb, title, action buttons). */
  header?: boolean;
  /** Action buttons next to the title. */
  actions?: number;
  region?: boolean;
  className?: string;
}

/**
 * Cards of label and field pairs as in the create and edit pages, with the
 * cancel and save buttons in the header.
 */
export function FormSkeleton({
  cards = 3,
  fieldsPerCard = 4,
  header = true,
  actions = 2,
  region = true,
  className,
}: FormSkeletonProps) {
  const content = (
    <div className={cn("max-w-5xl", className)}>
      {header && <PageHeaderSkeleton actions={actions} description />}
      <div
        className={cn(
          "grid grid-cols-1 gap-4 sm:gap-6",
          cards > 1 && "sm:grid-cols-2 lg:grid-cols-3",
        )}
      >
        {Array.from({ length: cards }, (_, card) => (
          <Card key={card} className="space-y-4 p-4">
            <Skeleton className="h-4 w-28" />
            <FormFieldsSkeleton fields={fieldsPerCard} />
          </Card>
        ))}
      </div>
    </div>
  );

  return region ? <SkeletonRegion>{content}</SkeletonRegion> : content;
}
