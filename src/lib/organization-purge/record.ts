/** The record that a purge of an organization has started, or has finished. */
import prisma from "@/lib/prisma";
import { PurgeError } from "@/lib/organization-purge/errors";

export async function hasPurgeStarted(
  organizationId: string,
): Promise<boolean> {
  const record = await prisma.organizationPurge.findUnique({
    where: { organizationId },
    select: { organizationId: true },
  });
  return Boolean(record);
}

/** For everything that must not happen to an organization that is going. */
export async function assertNoPurge(organizationId: string): Promise<void> {
  if (await hasPurgeStarted(organizationId)) {
    throw new PurgeError("purge_started");
  }
}
