import { auth } from "@/lib/auth";
import { headers } from "next/headers";
import Breadcrumb from "@/components/Breadcrumb";
import { getUserPermissions } from "@/lib/rbac";
import prisma from "@/lib/prisma";
import { isSuperAdmin } from "@/lib/super-admin";
import { isBillingEnabled } from "@/lib/deployment-mode";
import HelpPage from "./ui/HelpPage";

export const metadata = {
  title: "Asset Tracker - Help & FAQ",
  description: "Guides, FAQ, and keyboard shortcuts",
};

export default async function Page() {
  const session = await auth.api.getSession({ headers: await headers() });
  const isAdmin = !!session?.user?.isadmin;
  const userId = session?.user?.id ?? "";
  const permissions = userId
    ? Array.from(await getUserPermissions(userId))
    : [];
  // As on the settings page: the email comes from the database row.
  const account = isAdmin
    ? await prisma.user.findUnique({
        where: { userid: userId },
        select: { email: true },
      })
    : null;
  const superAdmin =
    isAdmin && (await isSuperAdmin({ id: userId, email: account?.email }));

  return (
    <>
      <Breadcrumb
        options={[
          { label: "Home", href: "/" },
          { label: "Help", href: "/help" },
        ]}
      />
      <HelpPage
        isAdmin={isAdmin}
        userId={userId}
        permissions={permissions}
        isSuperAdmin={superAdmin}
        billingEnabled={isBillingEnabled()}
      />
    </>
  );
}
