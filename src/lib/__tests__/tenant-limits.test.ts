import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { stubCloudMode } from "../../../tests/setup/cloud-mode";

vi.mock("@/lib/prisma");
vi.mock("@/lib/entitlements", () => ({
  getEffectiveEntitlements: vi.fn(),
}));

import {
  assertCapacity,
  assertSeatForReactivation,
  checkAssetLimit,
  checkUserLimit,
  remainingCapacity,
  requireAssetCapacity,
  requireUserCapacity,
  withCapacity,
} from "../tenant-limits";
import prisma from "@/lib/prisma";
import { getEffectiveEntitlements } from "@/lib/entitlements";
import { ForbiddenError, LimitError } from "@/lib/errors";

const mockPrisma = vi.mocked(prisma, true);
const mockEntitlements = vi.mocked(getEffectiveEntitlements);

function limits(maxAssets: number | null, maxUsers: number | null) {
  mockEntitlements.mockResolvedValue({ features: [], maxAssets, maxUsers });
}

beforeEach(() => {
  vi.clearAllMocks();
  limits(null, null);
  mockPrisma.asset.count.mockResolvedValue(0);
  mockPrisma.user.count.mockResolvedValue(0);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("without limits (self-hosted policy)", () => {
  it("never limits and runs no count", async () => {
    expect(await checkAssetLimit("org-1", 5000)).toEqual({
      allowed: true,
      current: 0,
      max: null,
    });
    expect(await checkUserLimit("org-1", 5000)).toMatchObject({
      allowed: true,
    });
    expect(mockPrisma.asset.count).not.toHaveBeenCalled();
    expect(mockPrisma.user.count).not.toHaveBeenCalled();
  });

  it("lets an organization-less creation through", async () => {
    await expect(requireAssetCapacity(null)).resolves.toBeUndefined();
    await expect(requireUserCapacity(null)).resolves.toBeUndefined();
  });

  it("takes no lock and counts nothing for an unlimited resource", async () => {
    await withCapacity("org-1", "assets", async () => "ok");

    expect(mockPrisma.$executeRaw).not.toHaveBeenCalled();
    expect(mockPrisma.asset.count).not.toHaveBeenCalled();
  });

  it("reports unlimited headroom", async () => {
    expect(await remainingCapacity("org-1", "assets")).toBeNull();
  });
});

describe("with limits", () => {
  beforeEach(() => {
    stubCloudMode();
    limits(100, 3);
  });

  describe("checks", () => {
    it("allows while there is room and reports the usage", async () => {
      mockPrisma.asset.count.mockResolvedValue(50);

      expect(await checkAssetLimit("org-1")).toEqual({
        allowed: true,
        current: 50,
        max: 100,
      });
      expect(mockPrisma.asset.count).toHaveBeenCalledWith({
        where: { organizationId: "org-1" },
      });
    });

    it("allows adding exactly up to the limit and blocks one more", async () => {
      mockPrisma.asset.count.mockResolvedValue(95);

      expect((await checkAssetLimit("org-1", 5)).allowed).toBe(true);
      expect((await checkAssetLimit("org-1", 6)).allowed).toBe(false);
    });

    it("blocks creation for an organization already over its limit", async () => {
      mockPrisma.asset.count.mockResolvedValue(120);

      expect((await checkAssetLimit("org-1")).allowed).toBe(false);
    });

    it("treats a zero limit as a real limit", async () => {
      limits(0, 0);

      expect((await checkAssetLimit("org-1")).allowed).toBe(false);
    });

    it("counts active users only", async () => {
      mockPrisma.user.count.mockResolvedValue(3);

      expect((await checkUserLimit("org-1")).allowed).toBe(false);
      expect(mockPrisma.user.count).toHaveBeenCalledWith({
        where: { organizationId: "org-1", isActive: true },
      });
    });

    it("denies an organization-less creation without querying", async () => {
      expect(await checkAssetLimit(null)).toEqual({
        allowed: false,
        current: 0,
        max: 0,
      });
      expect(mockEntitlements).not.toHaveBeenCalled();
    });
  });

  describe("require functions", () => {
    it("throw a LimitError carrying the resource and the limit", async () => {
      mockPrisma.asset.count.mockResolvedValue(100);

      const denial = await requireAssetCapacity("org-1").catch(
        (error: unknown) => error,
      );

      expect(denial).toBeInstanceOf(LimitError);
      expect(denial).toMatchObject({
        code: "limit_reached",
        resource: "assets",
        max: 100,
        statusCode: 403,
      });
      expect((denial as Error).message).not.toMatch(/plan|upgrade|price/i);
    });

    it("refuse an organization-less creation with organization_required", async () => {
      const denial = await requireUserCapacity(null).catch(
        (error: unknown) => error,
      );

      expect(denial).toBeInstanceOf(ForbiddenError);
      expect(denial).not.toBeInstanceOf(LimitError);
      expect(denial).toMatchObject({ code: "organization_required" });
    });
  });

  describe("remainingCapacity", () => {
    it("returns the free room and never goes below zero", async () => {
      mockPrisma.asset.count.mockResolvedValue(40);
      expect(await remainingCapacity("org-1", "assets")).toBe(60);

      mockPrisma.asset.count.mockResolvedValue(150);
      expect(await remainingCapacity("org-1", "assets")).toBe(0);
    });
  });

  describe("withCapacity", () => {
    it("locks the organization row, counts and writes inside one transaction", async () => {
      mockPrisma.asset.count.mockResolvedValue(10);
      const order: string[] = [];
      mockPrisma.$executeRaw.mockImplementationOnce((async () => {
        order.push("lock");
        return [{}];
      }) as never);
      mockPrisma.asset.count.mockImplementationOnce((async () => {
        order.push("count");
        return 10;
      }) as never);

      const result = await withCapacity("org-1", "assets", async () => {
        order.push("write");
        return "created";
      });

      expect(result).toBe("created");
      expect(order).toEqual(["lock", "count", "write"]);
      expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1);
    });

    it("writes nothing when the organization is at its limit", async () => {
      mockPrisma.asset.count.mockResolvedValue(100);
      const write = vi.fn();

      await expect(
        withCapacity("org-1", "assets", write),
      ).rejects.toBeInstanceOf(LimitError);
      expect(write).not.toHaveBeenCalled();
    });

    it("refuses an organization-less creation in cloud mode", async () => {
      const write = vi.fn();

      await expect(withCapacity(null, "users", write)).rejects.toMatchObject({
        code: "organization_required",
      });
      expect(write).not.toHaveBeenCalled();
    });

    it("cannot exceed the limit under concurrent creations", async () => {
      // Model the row lock: transactions on the organization run one after
      // another, and every created row is visible to the next count.
      let created = 98;
      let queue: Promise<unknown> = Promise.resolve();
      mockPrisma.$transaction.mockImplementation(((
        fn: (tx: unknown) => Promise<unknown>,
      ) => {
        const run = queue.then(() => fn(prisma));
        queue = run.catch(() => undefined);
        return run;
      }) as never);
      mockPrisma.asset.count.mockImplementation((async () => {
        await Promise.resolve();
        return created;
      }) as never);

      const results = await Promise.allSettled(
        Array.from({ length: 10 }, () =>
          withCapacity("org-1", "assets", async () => {
            await Promise.resolve();
            created += 1;
          }),
        ),
      );

      expect(created).toBe(100);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(2);
      for (const r of results.filter((r) => r.status === "rejected")) {
        expect((r as PromiseRejectedResult).reason).toBeInstanceOf(LimitError);
      }
    });
  });

  describe("assertCapacity", () => {
    it("reads the entitlements on the transaction client and locks with a row update", async () => {
      mockPrisma.user.count.mockResolvedValue(1);

      await assertCapacity(mockPrisma as never, "org-1", "users");

      expect(mockEntitlements).toHaveBeenCalledWith("org-1", mockPrisma);
      const [sql] = mockPrisma.$executeRaw.mock.calls[0] as unknown as [
        { strings: string[] },
      ];
      const schema = process.env.DB_SCHEMA || "assettool";
      expect(sql.strings.join("?")).toContain(
        `UPDATE "${schema}"."organizations"`,
      );
    });

    it("takes the count on the transaction client", async () => {
      mockPrisma.user.count.mockResolvedValue(2);

      await expect(
        assertCapacity(mockPrisma as never, "org-1", "users"),
      ).resolves.toBeUndefined();
      expect(mockPrisma.$executeRaw).toHaveBeenCalledTimes(1);
    });

    it("passes the number of records to add", async () => {
      mockPrisma.user.count.mockResolvedValue(1);

      await expect(
        assertCapacity(mockPrisma as never, "org-1", "users", 2),
      ).resolves.toBeUndefined();
      await expect(
        assertCapacity(mockPrisma as never, "org-1", "users", 3),
      ).rejects.toBeInstanceOf(LimitError);
    });
  });

  describe("assertSeatForReactivation", () => {
    it("throws a LimitError for users at the limit, not counting the user itself", async () => {
      mockPrisma.user.count.mockResolvedValue(3);

      const error = await assertSeatForReactivation(
        mockPrisma as never,
        "org-1",
        "user-1",
      ).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(LimitError);
      expect(error).toMatchObject({ resource: "users", max: 3 });
      expect(mockPrisma.user.count).toHaveBeenCalledWith({
        where: {
          organizationId: "org-1",
          isActive: true,
          userid: { not: "user-1" },
        },
      });
    });

    it("passes below the limit", async () => {
      mockPrisma.user.count.mockResolvedValue(2);

      await expect(
        assertSeatForReactivation(mockPrisma as never, "org-1", "user-1"),
      ).resolves.toBeUndefined();
    });

    it("does nothing for a user without an organization", async () => {
      await expect(
        assertSeatForReactivation(mockPrisma as never, null, "user-1"),
      ).resolves.toBeUndefined();
      expect(mockPrisma.user.count).not.toHaveBeenCalled();
    });
  });
});
