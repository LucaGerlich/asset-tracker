import { requirePageAccess } from "@/lib/page-guards";
import { notFound } from "next/navigation";
import ModelCreateForm from "../../create/ui/ModelCreateForm";
import { getModelById } from "@/lib/data";
import Breadcrumb from "@/components/Breadcrumb";

export const metadata = {
  title: "Asset Tracker - Edit Model",
};

export default async function Page({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  await requirePageAccess({});
  let model;
  try {
    model = await getModelById(id);
  } catch {
    notFound();
  }

  return (
    <>
      <Breadcrumb
        options={[
          { label: "Home", href: "/" },
          { label: "Models", href: "/models" },
          { label: "Edit" },
        ]}
      />
      <ModelCreateForm initialData={model} mode="edit" />
    </>
  );
}
