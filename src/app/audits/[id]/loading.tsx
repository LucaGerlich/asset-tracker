import { DetailSkeleton } from "@/components/skeletons/DetailSkeleton";

export default function Loading() {
  return <DetailSkeleton photo={false} cards={2} />;
}
