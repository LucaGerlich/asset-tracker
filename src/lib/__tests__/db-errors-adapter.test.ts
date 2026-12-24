import { describe, expect, it } from "vitest";
import { Prisma } from "@prisma/client";
import { isTransactionConflict } from "@/lib/db-errors";

/** What a raw query fails with through the pg driver adapter. */
const rawFailure = (originalCode: string) =>
  new Prisma.PrismaClientKnownRequestError("Raw query failed", {
    code: "P2010",
    clientVersion: "test",
    meta: { driverAdapterError: { cause: { originalCode } } },
  });

describe("isTransactionConflict for raw queries", () => {
  it.each(["40001", "40P01"])("is true for %s", (code) => {
    expect(isTransactionConflict(rawFailure(code))).toBe(true);
  });

  it("is false for another database error", () => {
    expect(isTransactionConflict(rawFailure("23505"))).toBe(false);
  });
});
