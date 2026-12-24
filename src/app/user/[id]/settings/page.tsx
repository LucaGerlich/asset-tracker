import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { headers } from "next/headers";
import Breadcrumb from "@/components/Breadcrumb";
import { getOrganizationContext } from "@/lib/organization-context";
import { loadUserSettings } from "./data";
import UserSettingsClient from "./ui/UserSettingsClient";
import MfaSettings from "./ui/MfaSettings";
import NotificationPreferences from "./ui/NotificationPreferences";
import ChangePasswordSection from "./ui/ChangePasswordSection";
import ReportSubscriptions from "./ui/ReportSubscriptions";
import SessionManagement from "./SessionManagement";

export const metadata = {
  title: "Asset Tracker - User Settings",
};

export default async function Page(props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const session = await auth.api.getSession({ headers: await headers() });

  // Only allow the user themselves or an admin to view settings
  if (!session?.user) redirect("/login");
  if (session.user.id !== params.id && !session.user.isadmin) {
    redirect("/dashboard");
  }

  const ctx = await getOrganizationContext();
  const { user, preferences, hasPassword } = await loadUserSettings(
    { id: session.user.id, organizationId: ctx?.organization?.id ?? null },
    params.id,
  );

  const breadcrumbOptions = [
    { label: "Home", href: "/" },
    { label: "Users", href: "/user" },
    {
      label: `${user.firstname} ${user.lastname}`,
      href: `/user/${user.userid}`,
    },
    { label: "Settings", href: `/user/${user.userid}/settings` },
  ];

  // Everything on this page acts on the signed-in account, so another user's
  // page shows none of it.
  if (session.user.id !== params.id) {
    return (
      <>
        <Breadcrumb options={breadcrumbOptions} />
        <div className="max-w-2xl">
          <h1 className="text-title">Settings</h1>
          <p className="text-muted-foreground mt-1 text-sm">
            Settings are personal. Only {user.firstname} {user.lastname} can
            view and change them.
          </p>
        </div>
      </>
    );
  }

  return (
    <>
      <Breadcrumb options={breadcrumbOptions} />
      <UserSettingsClient user={user} preferences={preferences} />
      <div className="mt-6 max-w-2xl">
        <NotificationPreferences />
      </div>
      <div className="mt-6 max-w-2xl">
        <ReportSubscriptions />
      </div>
      <div className="mt-6 max-w-2xl">
        <ChangePasswordSection />
      </div>
      <div className="mt-6 max-w-2xl">
        <MfaSettings
          enabled={user.twoFactorEnabled ?? false}
          requiresPassword={hasPassword}
        />
      </div>
      <div className="mt-6 max-w-2xl">
        <SessionManagement />
      </div>
    </>
  );
}
