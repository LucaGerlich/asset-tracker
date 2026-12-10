import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

interface ChartSkeletonProps {
  className?: string;
  /** Height of the plot area. */
  plotClassName?: string;
}

/** A chart card: title, description and a plot area. */
export function ChartSkeleton({
  className,
  plotClassName = "h-64",
}: ChartSkeletonProps) {
  return (
    <Card className={className}>
      <CardHeader>
        <Skeleton className="h-5 w-40" />
        <Skeleton className="h-3.5 w-56 max-w-full" />
      </CardHeader>
      <CardContent>
        <Skeleton className={cn("w-full", plotClassName)} />
      </CardContent>
    </Card>
  );
}
