import { describe, it, expect, vi } from "vitest";
import type { Prisma } from "@prisma/client";
import {
  BLOCKING_STATUSES,
  DISPOSAL_STATUSES,
  STATUS,
  findStatusId,
  isBlockingStatus,
} from "@/lib/asset-status";

describe("isBlockingStatus", () => {
  it.each(BLOCKING_STATUSES)("blocks %s", (name) => {
    expect(isBlockingStatus(name)).toBe(true);
  });

  it("ignores case and surrounding spaces", () => {
    expect(isBlockingStatus("  retired ")).toBe(true);
    expect(isBlockingStatus("LOST/STOLEN")).toBe(true);
  });

  it("does not block the working statuses or missing names", () => {
    expect(isBlockingStatus(STATUS.available)).toBe(false);
    expect(isBlockingStatus(STATUS.inUse)).toBe(false);
    expect(isBlockingStatus(STATUS.pending)).toBe(false);
    expect(isBlockingStatus(null)).toBe(false);
    expect(isBlockingStatus(undefined)).toBe(false);
  });

  it("keeps disposal statuses inside the blocking set", () => {
    for (const name of DISPOSAL_STATUSES) {
      expect(BLOCKING_STATUSES).toContain(name);
    }
  });
});

describe("findStatusId", () => {
  const makeTx = (row: { statustypeid: string } | null) => {
    const findFirst = vi.fn().mockResolvedValue(row);
    return {
      tx: { statusType: { findFirst } } as unknown as Prisma.TransactionClient,
      findFirst,
    };
  };

  it("looks the name up case-insensitively inside the organisation", async () => {
    const { tx, findFirst } = makeTx({ statustypeid: "s-1" });
    await expect(findStatusId(tx, "org-1", "Active")).resolves.toBe("s-1");
    expect(findFirst).toHaveBeenCalledWith({
      where: {
        statustypename: { equals: "Active", mode: "insensitive" },
        organizationId: "org-1",
      },
      select: { statustypeid: true },
    });
  });

  it("returns null when the organisation has no such status", async () => {
    const { tx } = makeTx(null);
    await expect(findStatusId(tx, "org-1", "Active")).resolves.toBeNull();
  });
});
