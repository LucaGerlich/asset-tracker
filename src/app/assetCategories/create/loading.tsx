import { FormSkeleton } from "@/components/skeletons/FormSkeleton";

export default function Loading() {
  return <FormSkeleton cards={1} fieldsPerCard={3} />;
}
