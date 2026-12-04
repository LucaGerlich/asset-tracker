import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import {
  createMockRequest,
  parseResponse,
} from "../../../../tests/setup/test-helpers";

vi.mock("@/lib/prisma");
vi.mock("@/lib/api-auth");
vi.mock("@/lib/logger");
vi.mock("@/lib/item-lock", () => ({
  lockItem: vi.fn().mockResolvedValue(true),
}));
vi.mock("@/lib/notifications", () => ({
  notifyReservationRequest: vi.fn().mockResolvedValue(undefined),
  notifyReservationDecision: vi.fn().mockResolvedValue(undefined),
}));

import { POST, PUT } from "@/app/api/asset/reservations/route";
import prisma from "@/lib/prisma";
import { hasEffectivePermission, requireApiAuth } from "@/lib/api-auth";
import { lockItem } from "@/lib/item-lock";

const mockPrisma = vi.mocked(prisma, true);

const ORG = "org-uuid-001";
const ASSET = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const admin = {
  id: "admin-1",
  isAdmin: true,
  organizationId: ORG,
  orgStatus: "active" as const,
};
const owner = { ...admin, id: "owner-1", isAdmin: false };
const other = { ...admin, id: "other-1", isAdmin: false };

const created = {
  id: "res-new",
  asset: { assetname: "Laptop", assettag: "A-1" },
  user: { firstname: "Ada", lastname: "Lovelace" },
};

const reserve = (startDate: string, endDate: string) =>
  POST(
    createMockRequest("/api/asset/reservations", {
      method: "POST",
      body: { assetId: ASSET, startDate, endDate },
    }) as NextRequest,
  );

const stored = (status: string) => ({
  id: "res-1",
  assetId: ASSET,
  userId: "owner-1",
  status,
  startDate: new Date("2026-12-01T00:00:00Z"),
  endDate: new Date("2026-12-03T00:00:00Z"),
  asset: { organizationId: ORG },
});

const put = (body: Record<string, unknown>) =>
  PUT(
    createMockRequest("/api/asset/reservations", {
      method: "PUT",
      body: { id: "res-1", ...body },
    }) as NextRequest,
  );

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireApiAuth).mockResolvedValue(owner as never);
  vi.mocked(lockItem).mockResolvedValue(true);
  vi.mocked(hasEffectivePermission).mockImplementation(
    async (user) => user.isAdmin === true || user.id === "manager-1",
  );
  mockPrisma.asset.findFirst.mockResolvedValue({ assetid: ASSET } as never);
  mockPrisma.assetReservation.findFirst.mockResolvedValue(null);
  mockPrisma.assetReservation.create.mockResolvedValue(created as never);
  mockPrisma.assetReservation.update.mockResolvedValue({
    ...created,
    asset: { assetid: ASSET, assetname: "Laptop", assettag: "A-1" },
    user: {
      userid: "owner-1",
      firstname: "O",
      lastname: "W",
      email: "o@x.test",
    },
  } as never);
});

describe("POST /api/asset/reservations: dates", () => {
  it("locks the asset, then checks overlap against pending and approved with half-open periods", async () => {
    const res = await reserve("2026-12-01T00:00:00Z", "2026-12-03T00:00:00Z");

    expect(res.status).toBe(201);
    expect(lockItem).toHaveBeenCalledWith(
      expect.anything(),
      "asset",
      ASSET,
      ORG,
    );
    expect(mockPrisma.assetReservation.findFirst).toHaveBeenCalledWith({
      where: {
        assetId: ASSET,
        status: { in: ["pending", "approved"] },
        startDate: { lt: new Date("2026-12-03T00:00:00Z") },
        endDate: { gt: new Date("2026-12-01T00:00:00Z") },
      },
      select: { id: true },
    });
    expect(vi.mocked(lockItem).mock.invocationCallOrder[0]).toBeLessThan(
      mockPrisma.assetReservation.findFirst.mock.invocationCallOrder[0],
    );
  });

  it("answers 409 for an overlapping reservation", async () => {
    mockPrisma.assetReservation.findFirst.mockResolvedValue({
      id: "res-x",
    } as never);

    const res = await reserve("2026-12-02T00:00:00Z", "2026-12-04T00:00:00Z");

    expect(res.status).toBe(409);
    expect(mockPrisma.assetReservation.create).not.toHaveBeenCalled();
  });

  it("answers 404 when the lock finds no asset", async () => {
    vi.mocked(lockItem).mockResolvedValue(false);
    const res = await reserve("2026-12-01T00:00:00Z", "2026-12-03T00:00:00Z");
    expect(res.status).toBe(404);
  });

  it("allows back-to-back reservations and one concurrent create wins", async () => {
    // Simulate the row lock with a mutex and an in-memory table.
    const rows: { start: number; end: number; status: string }[] = [];
    let tail: Promise<unknown> = Promise.resolve();
    mockPrisma.$transaction.mockImplementation((async (
      fn: (tx: unknown) => Promise<unknown>,
    ) => {
      const run = tail.then(() => fn(prisma));
      tail = run.catch(() => undefined);
      return run;
    }) as never);
    mockPrisma.assetReservation.findFirst.mockImplementation((async (args: {
      where: { startDate: { lt: Date }; endDate: { gt: Date } };
    }) => {
      const hit = rows.find(
        (row) =>
          row.start < args.where.startDate.lt.getTime() &&
          row.end > args.where.endDate.gt.getTime(),
      );
      return hit ? { id: "hit" } : null;
    }) as never);
    mockPrisma.assetReservation.create.mockImplementation((async (args: {
      data: { startDate: Date; endDate: Date };
    }) => {
      await Promise.resolve();
      rows.push({
        start: args.data.startDate.getTime(),
        end: args.data.endDate.getTime(),
        status: "pending",
      });
      return created;
    }) as never);

    const [first, second] = await Promise.all([
      reserve("2026-12-01T00:00:00Z", "2026-12-03T00:00:00Z"),
      reserve("2026-12-02T00:00:00Z", "2026-12-04T00:00:00Z"),
    ]);
    expect([first.status, second.status].sort()).toEqual([201, 409]);

    const backToBack = await reserve(
      "2026-12-03T00:00:00Z",
      "2026-12-05T00:00:00Z",
    );
    expect(backToBack.status).toBe(201);
  });
});

describe("PUT /api/asset/reservations: decisions", () => {
  it("approval locks the asset, rechecks overlap and leaves the asset untouched", async () => {
    vi.mocked(requireApiAuth).mockResolvedValue(admin as never);
    mockPrisma.assetReservation.findUnique.mockResolvedValue(
      stored("pending") as never,
    );

    const res = await put({ status: "approved" });

    expect(res.status).toBe(200);
    expect(lockItem).toHaveBeenCalledWith(
      expect.anything(),
      "asset",
      ASSET,
      ORG,
    );
    expect(mockPrisma.assetReservation.findFirst).toHaveBeenCalledWith({
      where: expect.objectContaining({
        assetId: ASSET,
        id: { not: "res-1" },
        status: { in: ["pending", "approved"] },
      }),
      select: { id: true },
    });
    expect(mockPrisma.userAssets.create).not.toHaveBeenCalled();
    expect(mockPrisma.asset.update).not.toHaveBeenCalled();
    expect(mockPrisma.statusType.findFirst).not.toHaveBeenCalled();
  });

  it("answers 409 when the dates now overlap another reservation", async () => {
    vi.mocked(requireApiAuth).mockResolvedValue(admin as never);
    mockPrisma.assetReservation.findUnique.mockResolvedValue(
      stored("pending") as never,
    );
    mockPrisma.assetReservation.findFirst.mockResolvedValue({
      id: "res-2",
    } as never);

    const res = await put({ status: "approved" });

    expect(res.status).toBe(409);
    expect(mockPrisma.assetReservation.update).not.toHaveBeenCalled();
  });

  it.each(["approved", "rejected", "completed"])(
    "lets an Asset Manager with the approve permission set %s",
    async (to) => {
      vi.mocked(requireApiAuth).mockResolvedValue({
        ...admin,
        id: "manager-1",
        isAdmin: false,
      } as never);
      mockPrisma.assetReservation.findUnique.mockResolvedValue(
        stored(to === "completed" ? "approved" : "pending") as never,
      );
      const res = await put({ status: to });
      expect(res.status).toBe(200);
    },
  );

  it.each(["rejected", "completed"])(
    "refuses a standard user for %s",
    async (to) => {
      mockPrisma.assetReservation.findUnique.mockResolvedValue(
        stored(to === "completed" ? "approved" : "pending") as never,
      );
      const res = await put({ status: to });
      expect(res.status).toBe(403);
    },
  );

  it("refuses approval by a standard user", async () => {
    mockPrisma.assetReservation.findUnique.mockResolvedValue(
      stored("pending") as never,
    );
    const res = await put({ status: "approved" });
    expect(res.status).toBe(403);
  });

  it("cancelling frees the dates without touching the asset", async () => {
    mockPrisma.assetReservation.findUnique.mockResolvedValue(
      stored("approved") as never,
    );

    const res = await put({ status: "cancelled" });

    expect(res.status).toBe(200);
    expect(mockPrisma.assetReservation.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: "cancelled" } }),
    );
    expect(mockPrisma.userAssets.deleteMany).not.toHaveBeenCalled();
    expect(mockPrisma.asset.update).not.toHaveBeenCalled();
  });

  it("does not let another user cancel", async () => {
    vi.mocked(requireApiAuth).mockResolvedValue(other as never);
    mockPrisma.assetReservation.findUnique.mockResolvedValue(
      stored("pending") as never,
    );
    const res = await put({ status: "cancelled" });
    expect(res.status).toBe(403);
  });

  it.each([
    ["rejected", "approved"],
    ["cancelled", "approved"],
    ["completed", "cancelled"],
    ["approved", "rejected"],
    ["pending", "completed"],
    ["approved", "approved"],
  ])("answers 400 when a %s reservation is set to %s", async (from, to) => {
    vi.mocked(requireApiAuth).mockResolvedValue(admin as never);
    mockPrisma.assetReservation.findUnique.mockResolvedValue(
      stored(from) as never,
    );

    const res = await put({ status: to });
    const { body } = await parseResponse<{ error: string }>(res);

    expect(res.status).toBe(400);
    expect(body.error).toContain(from);
    expect(mockPrisma.assetReservation.update).not.toHaveBeenCalled();
  });

  it.each([
    ["pending", "approved"],
    ["pending", "rejected"],
    ["pending", "cancelled"],
    ["approved", "cancelled"],
    ["approved", "completed"],
  ])("allows %s -> %s", async (from, to) => {
    vi.mocked(requireApiAuth).mockResolvedValue(admin as never);
    mockPrisma.assetReservation.findUnique.mockResolvedValue(
      stored(from) as never,
    );
    const res = await put({ status: to });
    expect(res.status).toBe(200);
  });

  it("answers 409 when another admin decided in between", async () => {
    vi.mocked(requireApiAuth).mockResolvedValueOnce(admin as never);
    mockPrisma.assetReservation.findUnique
      .mockResolvedValueOnce(stored("pending") as never)
      .mockResolvedValueOnce(stored("rejected") as never);

    const res = await put({ status: "approved" });

    expect(res.status).toBe(409);
  });
});
