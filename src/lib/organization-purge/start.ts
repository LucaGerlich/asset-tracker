/**
 * The point of no return: from here on the organization cannot be used or
 * brought back. Running it again changes nothing.
 */
import type { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { qualifiedTable } from "@/lib/db-schema";
import { getOrgStatus } from "@/lib/org-suspension";
import { PurgeError } from "@/lib/organization-purge/errors";
import { takePurgeLock } from "@/lib/organization-purge/lock";
import { addCounts } from "@/lib/organization-purge/record";

async function start(
  db: Prisma.TransactionClient,
  organizationId: string,
  confirm: string,
): Promise<void> {
  await takePurgeLock(db, organizationId);
  await db.$queryRawUnsafe(
    `SELECT 1 FROM ${qualifiedTable("organizations")}
       WHERE "id" = $1::uuid FOR UPDATE`,
    organizationId,
  );
  // Looked at again: it may have been reactivated or renamed meanwhile.
  const organization = await db.organization.findUnique({
    where: { id: organizationId },
  });
  if (!organization) throw new PurgeError("org_not_found");
  if (organization.slug !== confirm) {
    throw new PurgeError("confirm_mismatch");
  }
  if (getOrgStatus(organization) !== "locked_out") {
    throw new PurgeError("org_not_locked");
  }

  const members = { user: { organizationId } };
  const sessions = await db.sessions.deleteMany({ where: members });
  const apiKeys = await db.apiKey.deleteMany({ where: members });
  const scimTokens = await db.scimToken.deleteMany({
    where: { organizationId },
  });
  await db.user.updateMany({
    where: { organizationId, isActive: true },
    data: { isActive: false },
  });
  if (!organization.lockedAt) {
    await db.organization.update({
      where: { id: organizationId },
      data: { lockedAt: new Date() },
    });
  }

  const record = await db.organizationPurge.findUnique({
    where: { organizationId },
  });
  const rows = addCounts(record?.rows, {
    sessions: sessions.count,
    api_keys: apiKeys.count,
    scim_tokens: scimTokens.count,
  });
  await db.organizationPurge.upsert({
    where: { organizationId },
    create: { organizationId, rows },
    update: { finishedAt: null, rows },
  });
}

export async function startPurge(
  organizationId: string,
  confirm: string,
): Promise<void> {
  // The default of five seconds is short for a large organization.
  await prisma.$transaction((db) => start(db, organizationId, confirm), {
    timeout: 30_000,
  });
}
