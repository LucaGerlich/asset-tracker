import { requirePageAccess } from "@/lib/page-guards";
import Breadcrumb from "@/components/Breadcrumb";
import AuditLogViewer from "./ui/AuditLogViewer";

export const metadata = {
  title: "Admin - Audit Logs",
  description: "View and search system audit logs",
};

export default async function AuditLogsPage() {
  await requirePageAccess({ permission: "audit:view" });

  return (
    <div className="container mx-auto px-4 py-8">
      <Breadcrumb
        options={[
          { label: "Home", href: "/" },
          { label: "Admin", href: "/admin/settings" },
          { label: "Audit Logs" },
        ]}
      />
      <div className="mt-6">
        <AuditLogViewer />
      </div>
    </div>
  );
}
