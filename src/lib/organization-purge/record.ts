/** The record that a purge of an organization has started, or has finished. */
import type { Prisma } from "@prisma/client";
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
