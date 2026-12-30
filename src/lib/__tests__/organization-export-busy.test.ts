import { expect, it, vi } from "vitest";
import prisma from "@/lib/prisma";
import { BusyError } from "@/lib/errors";
import { buildDataExport } from "@/lib/organization-export/data";

vi.mock("@/lib/prisma", () => ({ default: { $transaction: vi.fn() } }));

it("prepares one data export at a time, and the next after it, also after a failure", async () => {
  const transaction = vi.mocked(prisma.$transaction);
  let fail: (error: Error) => void;
  transaction.mockReturnValueOnce(
    new Promise((_, reject) => {
      fail = reject;
    }),
  );
  const first = buildDataExport("org-1");
  await expect(buildDataExport("org-2")).rejects.toBeInstanceOf(BusyError);
  expect(transaction).toHaveBeenCalledTimes(1);

  fail(new Error("boom"));
  await expect(first).rejects.toThrow("boom");

  transaction.mockResolvedValueOnce("done");
  await expect(buildDataExport("org-2")).resolves.toBe("done");
});
