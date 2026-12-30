/** Who must not be deleted. */
import prisma from "@/lib/prisma";
import { getOrgStatus } from "@/lib/org-suspension";
import { getSuperAdminEmails } from "@/lib/super-admin";
import { PurgeError, type PurgeCode } from "@/lib/organization-purge/errors";

export function findOrganization(organizationId: string) {
  return prisma.organization.findUnique({
    where: { id: organizationId },
    select: {
      id: true,
      name: true,
      slug: true,
      createdAt: true,
      isActive: true,
      suspendedAt: true,
      lockedAt: true,
    },
  });
}

export type PurgeTarget = NonNullable<
  Awaited<ReturnType<typeof findOrganization>>
>;

export function assertConfirmed(
  organization: PurgeTarget,
  confirm: string,
): void {
  if (organization.slug !== confirm) {
    throw new PurgeError("confirm_mismatch");
  }
}

/**
 * Not isSuperAdmin(): it says no to an address that two accounts hold, and the
 * operator's account would then be deleted.
 */
async function hasPlatformAdmin(organizationId: string): Promise<boolean> {
  const admins = getSuperAdminEmails();
  const members = await prisma.user.findMany({
    where: { organizationId },
    select: { email: true },
  });
  return members.some(
    ({ email }) => email && admins.includes(email.trim().toLowerCase()),
  );
}

/** Everything that speaks against deleting this organization now. */
export async function refusals(
  organization: PurgeTarget,
): Promise<PurgeCode[]> {
  const codes: PurgeCode[] = [];
  if (getOrgStatus(organization) !== "locked_out") {
    codes.push("org_not_locked");
  }
  if (await hasPlatformAdmin(organization.id)) {
    codes.push("platform_admin_member");
  }
  const sso = process.env.SSO_DEFAULT_ORGANIZATION_ID?.trim().toLowerCase();
  if (sso === organization.id) codes.push("default_sso_organization");
  return codes;
}
