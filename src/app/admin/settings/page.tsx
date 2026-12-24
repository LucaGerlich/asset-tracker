import { requirePageAccess } from "@/lib/page-guards";
import AdminSettingsPage from "./ui/AdminSettingsPage";
import Breadcrumb from "@/components/Breadcrumb";
import prisma from "@/lib/prisma";
import { isSuperAdmin } from "@/lib/super-admin";
import { isBillingEnabled, isCloudMode } from "@/lib/deployment-mode";
import { isLegacyBillingActive } from "@/lib/legacy-billing";
import { HIDDEN_SETTING_KEY_PREFIXES, MASKED_VALUE } from "@/lib/settings-keys";
import { getEnvEmailConfig } from "@/lib/env-email-config";
import {
  getCustomFields,
  getDepreciationCategories,
  getStatusTypes,
  getUsers,
} from "./data";

export const metadata = {
  title: "Admin Settings - Asset Tracker",
  description: "Configure system settings and preferences",
};

type GroupedSettings = Record<
  string,
  Array<{
    id: string;
    key: string;
    value: string | null;
    type: string;
    description: string | null;
    isEncrypted: boolean;
  }>
>;

/**
 * Platform-wide system settings, grouped by category. The table is shared by
 * every tenant: call this only for a super-admin. Rows with a
 * HIDDEN_SETTING_KEY_PREFIXES prefix (the short-lived sso.token.* login rows
 * and the deployment.* marker) are never part of the configuration and never
 * leave the server.
 */
async function getSystemSettings(): Promise<GroupedSettings> {
  const settings = await prisma.system_settings.findMany({
    where: {
      NOT: HIDDEN_SETTING_KEY_PREFIXES.map((prefix) => ({
        settingKey: { startsWith: prefix },
      })),
    },
    orderBy: [{ category: "asc" }, { settingKey: "asc" }],
  });

  // Group settings by category
  const grouped: GroupedSettings = {};

  for (const setting of settings) {
    if (!grouped[setting.category]) {
      grouped[setting.category] = [];
    }
    grouped[setting.category].push({
      id: setting.id,
      key: setting.settingKey,
      value: setting.isEncrypted ? MASKED_VALUE : setting.settingValue,
      type: setting.settingType,
      description: setting.description,
      isEncrypted: setting.isEncrypted,
    });
  }

  return grouped;
}

type EmailTemplates = Awaited<ReturnType<typeof getEmailTemplates>>;

// Email templates have no organization: they are platform-wide.
async function getEmailTemplates() {
  return await prisma.email_templates.findMany({
    orderBy: { name: "asc" },
  });
}

async function getLabelTemplates(organizationId: string | null) {
  // Fail closed: a user without an organization sees no templates.
  if (!organizationId) return [];
  return await prisma.label_templates.findMany({
    where: { organizationId },
    orderBy: { name: "asc" },
  });
}

export default async function Page() {
  const ctx = await requirePageAccess({});

  const adminUser = await prisma.user.findUnique({
    where: { userid: ctx.userId },
    select: { organizationId: true, email: true },
  });

  // Determine if current admin is a platform super-admin. The email comes from
  // the database row, never from the session.
  const isSuperAdminUser = await isSuperAdmin({
    id: ctx.userId,
    email: adminUser?.email,
  });

  const [
    settings,
    users,
    emailTemplates,
    labelTemplates,
    customFields,
    depreciationCategories,
    statuses,
  ] = await Promise.all([
    // Only super-admins see platform settings; everyone else gets none.
    isSuperAdminUser
      ? getSystemSettings()
      : Promise.resolve<GroupedSettings>({}),
    getUsers(adminUser?.organizationId ?? null),
    isSuperAdminUser
      ? getEmailTemplates()
      : Promise.resolve<EmailTemplates>([]),
    getLabelTemplates(adminUser?.organizationId ?? null),
    getCustomFields(adminUser?.organizationId ?? null),
    getDepreciationCategories(adminUser?.organizationId ?? null),
    getStatusTypes(adminUser?.organizationId ?? null),
  ]);

  // Platform mailer configured via environment variables (super-admins only)
  const envEmailConfig = getEnvEmailConfig(isSuperAdminUser);

  const breadcrumbOptions = [
    { label: "Home", href: "/" },
    { label: "Admin Settings", href: "/admin/settings" },
  ];

  return (
    <>
      <Breadcrumb options={breadcrumbOptions} />
      <AdminSettingsPage
        settings={settings}
        users={users}
        emailTemplates={emailTemplates}
        labelTemplates={labelTemplates}
        customFields={customFields}
        depreciationCategories={depreciationCategories}
        envEmailConfig={envEmailConfig}
        statuses={statuses}
        isSuperAdmin={isSuperAdminUser}
        features={ctx.entitlements.features}
        cloudMode={isCloudMode()}
        billingEnabled={isBillingEnabled()}
        legacyBilling={isLegacyBillingActive()}
      />
    </>
  );
}
