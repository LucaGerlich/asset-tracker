import { requirePageAccess } from "@/lib/page-guards";
import Breadcrumb from "@/components/Breadcrumb";
import AuditLogViewer from "./ui/AuditLogViewer";

export const metadata = {
  title: "Admin - Audit Logs",
  description: "View and search system audit logs",
};

export default async function AuditLogsPage() {
  const ctx = await requirePageAccess({ permission: "audit:view" });

  return (
    <div>
      <Breadcrumb
        options={[
          { label: "Home", href: "/" },
          { label: "Admin", href: "/admin/settings" },
          { label: "Audit Logs" },
        ]}
      />
      <div className="mt-6">
        <AuditLogViewer canExport={ctx.permissions.has("report:export")} />
      </div>
    </div>
  );
}
