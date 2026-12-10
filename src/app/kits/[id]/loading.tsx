import { DetailSkeleton } from "@/components/skeletons/DetailSkeleton";

export default function Loading() {
  return <DetailSkeleton photo={false} stats={0} cards={2} />;
}
