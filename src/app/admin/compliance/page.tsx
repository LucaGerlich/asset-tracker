import { redirect } from "next/navigation";
import Breadcrumb from "@/components/Breadcrumb";
import ComplianceDashboard from "./ui/ComplianceDashboard";
import { requireAuth } from "@/lib/auth-guards";

export const metadata = {
  title: "Compliance Reporting - Asset Tracker",
  description: "SOX/HIPAA compliance reporting and audit dashboard",
};

export default async function CompliancePage() {
  const session = await requireAuth();

  if (!session.user.isAdmin) {
    redirect("/dashboard");
  }

  return (
    <div>
      <Breadcrumb
        options={[
          { label: "Home", href: "/" },
          { label: "Admin", href: "/admin/settings" },
          { label: "Compliance Reporting" },
        ]}
      />
      <div className="mt-6">
        <ComplianceDashboard />
      </div>
    </div>
  );
}
