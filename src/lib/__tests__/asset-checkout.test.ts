import { describe, expect, it } from "vitest";
import { Prisma } from "@prisma/client";
import { ALREADY_CHECKED_OUT, isCheckoutConflict } from "@/lib/asset-checkout";

describe("isCheckoutConflict", () => {
  // What the driver reports when a serializable transaction fails at commit.
  const atCommit = Object.assign(new Error("write conflict"), {
    name: "DriverAdapterError",
    cause: { originalCode: "40001" },
  });
  const aborted = new Prisma.PrismaClientKnownRequestError("aborted", {
    code: "P2034",
    clientVersion: "test",
  });

  it.each([new Error(ALREADY_CHECKED_OUT), aborted, atCommit])(
    "is true for %s",
    (error) => expect(isCheckoutConflict(error)).toBe(true),
  );

  it("is false for other errors", () => {
    expect(isCheckoutConflict(new Error("boom"))).toBe(false);
    expect(isCheckoutConflict(null)).toBe(false);
  });
});
