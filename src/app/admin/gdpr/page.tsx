import { redirect } from "next/navigation";
import Breadcrumb from "@/components/Breadcrumb";
import { OrganizationExportCard } from "@/components/OrganizationExportCard";
import { isCloudMode } from "@/lib/deployment-mode";
import prisma from "@/lib/prisma";
import { isSuperAdmin } from "@/lib/super-admin";
import GDPRDashboard from "./ui/GDPRDashboard";
import { requireAuth } from "@/lib/auth-guards";

export const metadata = {
  title: "GDPR Management - Asset Tracker",
  description:
    "Manage GDPR data exports, anonymization, and retention policies",
};

export default async function GDPRPage() {
  const session = await requireAuth();

  if (!session.user.isAdmin) {
    redirect("/dashboard");
  }

  // Retention is one deployment-wide setting: only a platform super-admin may
  // change it. The email comes from the database row, never from the session.
  const adminUser = await prisma.user.findUnique({
    where: { userid: session.user.id },
    select: { email: true },
  });
  const mayExport =
    !!session.user.organizationId && process.env.DEMO_MODE !== "true";
  const canEditRetention = await isSuperAdmin({
    id: session.user.id,
    email: adminUser?.email,
  });

  return (
    <div>
      <Breadcrumb
        options={[
          { label: "Home", href: "/" },
          { label: "Admin", href: "/admin/settings" },
          { label: "GDPR Management" },
        ]}
      />
      <div className="mt-6">
        <GDPRDashboard
          canEditRetention={canEditRetention}
          organizationExport={
            mayExport && (
              <OrganizationExportCard showRetention={isCloudMode()} />
            )
          }
        />
      </div>
    </div>
  );
}
