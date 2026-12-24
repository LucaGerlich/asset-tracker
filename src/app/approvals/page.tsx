import { requirePageAccess } from "@/lib/page-guards";
import { HAND_OUT_PERMISSIONS } from "@/lib/request-items";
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
      <ApprovalsPageClient
        canDecide={ctx.permissions.has("reservation:approve")}
        handOutTypes={Object.keys(HAND_OUT_PERMISSIONS).filter((type) =>
          ctx.permissions.has(HAND_OUT_PERMISSIONS[type]),
        )}
      />
    </>
  );
}
