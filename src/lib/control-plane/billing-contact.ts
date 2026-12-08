import prisma from "@/lib/prisma";

/**
 * The person the control plane writes to about an organization's billing: its
 * oldest active admin that has an email address.
 */
export interface BillingContact {
  userId: string;
  email: string;
  emailVerified: boolean;
}

/**
 * Billing contacts for several organizations with one query (the internal list
 * endpoint passes up to 100 ids, so a lookup per organization would be N+1).
 *
 * Rules, in the query so the database does the filtering:
 * - an admin (`isadmin`) that is active (`isActive`) with a non-empty email;
 * - whose time-limited access (`accessExpiresAt`) has not run out. The expiry
 *   cron runs once a day, so an expired admin can still be flagged active;
 * - the oldest first by `creation_date`, ties broken by `userid`, so the result
 *   is deterministic. The first row per organization wins.
 *
 * Organizations without such an admin are absent from the map. `emailVerified`
 * is reported as stored: native sign-ups never set it, so a consumer must not
 * require it.
 */
export async function getBillingContacts(
  orgIds: readonly string[],
): Promise<Map<string, BillingContact>> {
  const contacts = new Map<string, BillingContact>();
  if (orgIds.length === 0) return contacts;

  const admins = await prisma.user.findMany({
    where: {
      organizationId: { in: [...orgIds] },
      isadmin: true,
      isActive: true,
      AND: [{ email: { not: null } }, { email: { not: "" } }],
      OR: [{ accessExpiresAt: null }, { accessExpiresAt: { gt: new Date() } }],
    },
    orderBy: [{ creation_date: "asc" }, { userid: "asc" }],
    select: {
      organizationId: true,
      userid: true,
      email: true,
      emailVerified: true,
    },
  });

  for (const admin of admins) {
    if (!admin.organizationId || !admin.email) continue;
    if (contacts.has(admin.organizationId)) continue;
    contacts.set(admin.organizationId, {
      userId: admin.userid,
      email: admin.email,
      emailVerified: admin.emailVerified,
    });
  }
  return contacts;
}
