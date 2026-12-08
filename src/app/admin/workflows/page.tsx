import { requirePageAccess } from "@/lib/page-guards";
import Breadcrumb from "@/components/Breadcrumb";
import { allowsFeature } from "@/lib/entitlements-shared";
import WorkflowsPageClient from "./ui/WorkflowsPageClient";

export const metadata = {
  title: "Admin - Automation Rules",
  description: "Manage automation rules and workflows",
};

export default async function WorkflowsPage() {
  const ctx = await requirePageAccess({});
  // Without the feature the rules stay listed, deactivatable and deletable.
  const canEdit = allowsFeature(ctx.entitlements, "workflow_automation");

  return (
    <div className="container mx-auto px-4 py-8">
      <Breadcrumb
        options={[
          { label: "Home", href: "/" },
          { label: "Admin", href: "/admin/settings" },
          { label: "Automation Rules" },
        ]}
      />
      <div className="mt-6">
        <WorkflowsPageClient canEdit={canEdit} />
      </div>
    </div>
  );
}
