import { requirePageAccess } from "@/lib/page-guards";
import Breadcrumb from "@/components/Breadcrumb";
import ApprovalsPageClient from "./ui/ApprovalsPageClient";

export const metadata = {
  title: "Asset Tracker - Approvals",
  description: "Manage and review approval requests",
};

export default async function Page() {
  const ctx = await requirePageAccess({ permission: "reservation:view" });

  const breadcrumbOptions = [
    { label: "Home", href: "/" },
    { label: "Approvals", href: "/approvals" },
  ];

  return (
    <>
      <Breadcrumb options={breadcrumbOptions} />
      <ApprovalsPageClient isAdmin={ctx.isAdmin} />
    </>
  );
}
