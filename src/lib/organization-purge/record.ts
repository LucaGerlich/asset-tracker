/** The record that a purge of an organization has started, or has finished. */
import type { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { lockOrganization } from "@/lib/tenant-limits";
import { PurgeError } from "@/lib/organization-purge/errors";

/** For everything that must not happen to an organization that is going. */
export async function assertNoPurge(
  organizationId: string,
  db: Prisma.TransactionClient = prisma,
): Promise<void> {
  const record = await db.organizationPurge.findUnique({
    where: { organizationId },
    select: { organizationId: true },
  });
  if (record) throw new PurgeError("purge_started");
}

/**
 * Changes an organization, unless a purge of it has started. Both lock its row
 * first, so neither can slip in between the other's check and write.
 */
export function changeUnlessPurged<T>(
  organizationId: string,
  change: (db: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return prisma.$transaction(async (db) => {
    await lockOrganization(db, organizationId);
    await assertNoPurge(organizationId, db);
    return change(db);
  });
}

/** Numbers of rows per table, as the record keeps them. */
export function addCounts(
  stored: unknown,
  added: Record<string, number>,
): Record<string, number> {
  const total = { ...((stored ?? {}) as Record<string, number>) };
  for (const [table, rows] of Object.entries(added)) {
    if (rows > 0) total[table] = (total[table] ?? 0) + rows;
  }
  return total;
}

/** In the transaction that deletes the rows. */
export async function finishRecord(
  db: Prisma.TransactionClient,
  organizationId: string,
  rows: Record<string, number>,
): Promise<void> {
  const record = await db.organizationPurge.findUniqueOrThrow({
    where: { organizationId },
  });
  await db.organizationPurge.update({
    where: { organizationId },
    data: { finishedAt: new Date(), rows: addCounts(record.rows, rows) },
  });
}

/** Rows that were found after the deletion. */
export async function addDeletedRows(
  organizationId: string,
  rows: Record<string, number>,
): Promise<void> {
  if (Object.values(rows).every((count) => count === 0)) return;
  const record = await prisma.organizationPurge.findUniqueOrThrow({
    where: { organizationId },
  });
  await prisma.organizationPurge.update({
    where: { organizationId },
    data: { rows: addCounts(record.rows, rows) },
  });
}

export async function addDeletedFiles(
  organizationId: string,
  files: number,
): Promise<void> {
  if (files === 0) return;
  await prisma.organizationPurge.update({
    where: { organizationId },
    data: { files: { increment: files } },
  });
}

export interface FinishedPurge {
  done: true;
  purge: {
    startedAt: string;
    finishedAt: string;
    rows: Record<string, number>;
    files: number;
  };
}

export async function findFinishedPurge(
  organizationId: string,
): Promise<FinishedPurge | null> {
  const record = await prisma.organizationPurge.findUnique({
    where: { organizationId },
  });
  if (!record?.finishedAt) return null;
  return {
    done: true,
    purge: {
      startedAt: record.startedAt.toISOString(),
      finishedAt: record.finishedAt.toISOString(),
      rows: addCounts(record.rows, {}),
      files: record.files,
    },
  };
}
