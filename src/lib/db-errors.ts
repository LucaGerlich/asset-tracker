import { Prisma } from "@prisma/client";

/**
 * True when the database aborted a transaction because of a concurrent one:
 * a serialization failure (Prisma P2034, or Postgres 40001 from a raw query)
 * or a deadlock (Postgres 40P01, which Prisma reports as a raw-query failure or
 * an unknown request error). The
 * caller can retry or answer 409.
 */
export function isTransactionConflict(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2034") return true;
    if (error.code !== "P2010") return false;
    // A raw query carries the Postgres code itself; the driver adapter nests it.
    const meta = error.meta as
      | {
          code?: unknown;
          driverAdapterError?: { cause?: { originalCode?: unknown } };
        }
      | undefined;
    const sqlState =
      meta?.driverAdapterError?.cause?.originalCode ?? meta?.code;
    return sqlState === "40001" || sqlState === "40P01";
  }
  // A serializable transaction can also fail at commit, which Prisma passes on
  // as the driver adapter's own error.
  if (error instanceof Error && error.name === "DriverAdapterError") {
    const cause = error.cause as { originalCode?: unknown } | undefined;
    return cause?.originalCode === "40001" || cause?.originalCode === "40P01";
  }
  return (
    error instanceof Prisma.PrismaClientUnknownRequestError &&
    /40P01|deadlock detected/i.test(error.message)
  );
}
