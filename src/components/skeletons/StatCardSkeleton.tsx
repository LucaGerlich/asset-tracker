import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

/** A metric card: label, big number and a short caption. */
export function StatCardSkeleton() {
  return (
    <Card className="space-y-3 p-4">
      <Skeleton className="h-3.5 w-24" />
      <Skeleton className="h-8 w-20" />
      <Skeleton className="h-3 w-32" />
    </Card>
  );
}
