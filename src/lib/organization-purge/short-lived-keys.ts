/**
 * Rate limits, cached lists and sign-in lockouts whose keys name the
 * organization, its members or their addresses. They would expire by
 * themselves, but not at once.
 */
import type { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { logger } from "@/lib/logger";
import { qualifiedTable } from "@/lib/db-schema";
import type { OrganizationScope } from "@/lib/organization-data";

/**
 * The keys of the purge calls themselves. A second call writes them while the
 * first one deletes, so they are left until that has been committed.
 */
const INTERNAL_PATH = "%:/api/internal/%";

const escapeLike = (value: string) => value.replace(/[\\%_]/g, "\\$&");

const list = (parameter: string) =>
  `(SELECT jsonb_array_elements_text(${parameter}::jsonb))`;

async function tableExists(
  db: Prisma.TransactionClient,
  table: string,
): Promise<boolean> {
  const [{ found }] = await db.$queryRawUnsafe<{ found: boolean }[]>(
    `SELECT to_regclass($1) IS NOT NULL AS found`,
    qualifiedTable(table),
  );
  return found;
}

/** Call it while the members still exist. */
export async function deleteShortLivedKeys(
  db: Prisma.TransactionClient,
  { organizationId, userIds, emails }: OrganizationScope,
): Promise<void> {
  const members = await db.user.findMany({
    where: { organizationId },
    select: { username: true },
  });
  const ids = [organizationId, ...userIds].map((id) => `%${escapeLike(id)}%`);
  const addresses = emails.map((email) => email.toLowerCase());
  const usernames = members.flatMap(
    (member) => member.username?.toLowerCase() || [],
  );
  const suffixes = addresses.map((address) => `%:${escapeLike(address)}`);
  const rules = [
    { table: "rate_limits", exact: addresses, like: suffixes },
    { table: "cache", exact: addresses, like: suffixes },
    // A lockout is kept under whatever was typed to sign in.
    {
      table: "account_lockouts",
      exact: [...addresses, ...usernames],
      like: [],
    },
  ];
  for (const { table, exact, like } of rules) {
    if (!(await tableExists(db, table))) continue;
    await db.$executeRawUnsafe(
      `DELETE FROM ${qualifiedTable(table)}
       WHERE ("key" ILIKE ANY ${list("$1")}
           OR lower("key") = ANY ${list("$2")}
           OR lower("key") LIKE ANY ${list("$3")})
         AND "key" NOT LIKE $4`,
      JSON.stringify(ids),
      JSON.stringify(exact),
      JSON.stringify(like),
      INTERNAL_PATH,
    );
  }
}

/** After the deletion is committed; these keys expire within minutes anyway. */
export async function deleteInternalRateKeys(
  organizationId: string,
): Promise<void> {
  try {
    if (!(await tableExists(prisma, "rate_limits"))) return;
    await prisma.$executeRawUnsafe(
      `DELETE FROM ${qualifiedTable("rate_limits")} WHERE "key" ILIKE $1`,
      `%${escapeLike(organizationId)}%`,
    );
  } catch (error) {
    logger.error("Rate limit keys of a purged organization were left", {
      organizationId,
      error,
    });
  }
}
