import { requirePageAccess } from "@/lib/page-guards";
import AuditCampaignForm from "./ui/AuditCampaignForm";
import Breadcrumb from "@/components/Breadcrumb";
import { getCategories, getLocation } from "@/lib/data";

export const metadata = {
  title: "Asset Tracker - Create Audit",
};

export default async function CreateAuditPage() {
  await requirePageAccess({ permission: "audit_campaign:create" });
  const [locations, categories] = await Promise.all([
    getLocation(),
    getCategories(),
  ]);

  return (
    <div className="space-y-6 p-6">
      <Breadcrumb
        options={[
          { label: "Home", href: "/" },
          { label: "Audits", href: "/audits" },
          { label: "Create Audit" },
        ]}
      />
      <h1 className="text-title">Create Audit Campaign</h1>
      <AuditCampaignForm locations={locations} categories={categories} />
    </div>
  );
}
