import PageSkeleton from "@/components/PageSkeleton";

export default function Loading() {
  return <PageSkeleton columns={10} selectable filters={6} rows={10} />;
}
