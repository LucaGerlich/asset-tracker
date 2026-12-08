import { requirePageAccess } from "@/lib/page-guards";
import KitCreateForm from "./ui/KitCreateForm";
import Breadcrumb from "@/components/Breadcrumb";

export const metadata = {
  title: "Asset Tracker - Create Kit",
};

export default async function CreateKitPage() {
  await requirePageAccess({ permission: "kit:create" });

  return (
    <div className="space-y-6 p-6">
      <Breadcrumb
        options={[
          { label: "Home", href: "/" },
          { label: "Kits", href: "/kits" },
          { label: "Create Kit" },
        ]}
      />
      <h1 className="text-2xl font-semibold">Create Kit</h1>
      <KitCreateForm />
    </div>
  );
}
