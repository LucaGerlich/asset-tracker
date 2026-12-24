import prisma from "@/lib/prisma";
import { isSuperAdmin } from "@/lib/super-admin";

/**
 * Who may read the Freshdesk tickets: the account is one integration for the
 * whole installation, so super-admins only.
 */
export async function mayReadFreshdesk(user: {
  id?: string;
  email?: string | null;
  isAdmin?: boolean;
}): Promise<boolean> {
  return user.isAdmin === true && (await isSuperAdmin(user));
}

/** True when a domain and an API key are stored. */
export async function isFreshdeskConnected(): Promise<boolean> {
  const count = await prisma.system_settings.count({
    where: {
      settingKey: { in: ["freshdesk_domain", "freshdesk_api_key"] },
      settingValue: { not: "" },
    },
  });
  return count === 2;
}
