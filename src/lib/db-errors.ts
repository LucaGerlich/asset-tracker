import { Prisma } from "@prisma/client";

/**
 * True when the database aborted a transaction because of a concurrent one:
 * a serialization failure (Prisma P2034) or a deadlock (Postgres 40P01, which
 * Prisma reports as a raw-query failure or an unknown request error). The
 * caller can retry or answer 409.
 */
export function isTransactionConflict(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2034") return true;
    const meta = error.meta as { code?: unknown } | undefined;
    return error.code === "P2010" && meta?.code === "40P01";
  }
  return (
    error instanceof Prisma.PrismaClientUnknownRequestError &&
    /40P01|deadlock detected/i.test(error.message)
  );
}
