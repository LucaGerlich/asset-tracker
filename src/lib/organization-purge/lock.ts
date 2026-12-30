import type { Prisma } from "@prisma/client";
import { PurgeError } from "@/lib/organization-purge/errors";

/** One purge of an organization at a time, until the transaction ends. */
export async function takePurgeLock(
  db: Prisma.TransactionClient,
  organizationId: string,
): Promise<void> {
  const [{ locked }] = await db.$queryRawUnsafe<{ locked: boolean }[]>(
    `SELECT pg_try_advisory_xact_lock(hashtextextended($1, 0)) AS locked`,
    `organization-purge:${organizationId}`,
  );
  if (!locked) throw new PurgeError("purge_running");
}
