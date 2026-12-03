/**
 * Resolve the value typed into the login field (email or username) to a user.
 *
 * The email is matched ignoring case, as sign-in lowercases it anyway. An
 * email match always wins over a username match, so a username that happens
 * to equal someone's email address cannot take over that login.
 */

import prisma from "@/lib/prisma";
import { findUserByEmailInsensitive } from "@/lib/user-email-query";
import type { Prisma } from "@prisma/client";

/**
 * The key under which failed attempts and locks are stored: the account's own
 * email when the user is known, otherwise the typed value, always lowercased,
 * so every spelling of one address shares one counter.
 */
export function lockoutKeyFor(
  identifier: string,
  user: { email: string | null } | null,
): string {
  return (user?.email ?? identifier).trim().toLowerCase();
}

export async function findUserByLoginIdentifier<S extends Prisma.userSelect>(
  identifier: string,
  select: S,
) {
  const match = await findUserByEmailInsensitive(identifier);
  if (match) {
    const byEmail = await prisma.user.findFirst({
      where: { userid: match.userid },
      select,
    });
    if (byEmail) return byEmail;
  }
  return prisma.user.findFirst({ where: { username: identifier }, select });
}
