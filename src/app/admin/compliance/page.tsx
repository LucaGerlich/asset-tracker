import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { headers } from "next/headers";
import Breadcrumb from "@/components/Breadcrumb";
import ComplianceDashboard from "./ui/ComplianceDashboard";

export const metadata = {
  title: "Compliance Reporting - Asset Tracker",
  description: "SOX/HIPAA compliance reporting and audit dashboard",
};

export default async function CompliancePage() {
  const session = await auth.api.getSession({ headers: await headers() });

  if (!session?.user) {
    redirect("/login");
  }

  if (!session.user.isadmin) {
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
