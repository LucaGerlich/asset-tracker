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
vi.mock("@/lib/audit-log", () => ({
  createAuditLog: vi.fn().mockResolvedValue(undefined),
  AUDIT_ACTIONS: {
    REQUEST: "REQUEST",
    APPROVE: "APPROVE",
    REJECT: "REJECT",
    UPDATE: "UPDATE",
  },
}));
vi.mock("@/lib/webhooks", () => ({
  triggerWebhook: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/notifications", () => ({
  notifyReservationRequest: vi.fn().mockResolvedValue([]),
  notifyReservationDecision: vi.fn().mockResolvedValue([]),
  notifyReservationCancelled: vi.fn().mockResolvedValue([]),
}));

import { GET, POST, PUT } from "@/app/api/asset/reservations/route";
import prisma from "@/lib/prisma";
import {
  hasEffectivePermission,
  requireApiAuth,
  requirePermission,
} from "@/lib/api-auth";
import { ForbiddenError } from "@/lib/errors";
import { createAuditLog } from "@/lib/audit-log";
import { triggerWebhook } from "@/lib/webhooks";
import { lockItem } from "@/lib/item-lock";
import { notifyReservationCancelled } from "@/lib/notifications";

const mockPrisma = vi.mocked(prisma, true);

const ORG = "org-uuid-001";
const ASSET = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const admin = {
  id: "admin-1",
  isAdmin: true,
  organizationId: ORG,
  orgStatus: "active" as const,
};
const owner = {
  ...admin,
  id: "owner-1",
  isAdmin: false,
  canRequest: true,
};
const other = {
  ...admin,
  id: "other-1",
  isAdmin: false,
  canRequest: true,
};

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
  id: "aaaaaaaa-0000-4000-8000-000000000001",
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
      body: { id: "aaaaaaaa-0000-4000-8000-000000000001", ...body },
    }) as NextRequest,
  );

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireApiAuth).mockResolvedValue(owner as never);
  vi.mocked(lockItem).mockResolvedValue(true);
  vi.mocked(requirePermission).mockResolvedValue(owner as never);
  vi.mocked(hasEffectivePermission).mockImplementation(
    async (user) => user.isAdmin === true || user.id === "manager-1",
  );
  mockPrisma.asset.findFirst.mockResolvedValue({ assetid: ASSET } as never);
  mockPrisma.user.findFirst.mockResolvedValue({ isActive: true } as never);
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

describe("reservations: input validation", () => {
  const postBody = (body: Record<string, unknown>) =>
    POST(
      createMockRequest("/api/asset/reservations", {
        method: "POST",
        body: {
          assetId: ASSET,
          startDate: "2031-12-01T00:00:00Z",
          endDate: "2031-12-03T00:00:00Z",
          ...body,
        },
      }) as NextRequest,
    );

  it("answers 400 for an asset id that is not a uuid", async () => {
    const res = await postBody({ assetId: "not-a-uuid" });
    expect(res.status).toBe(400);
    expect(mockPrisma.assetReservation.create).not.toHaveBeenCalled();
  });

  it("answers 400 for notes that are an object", async () => {
    const res = await postBody({ notes: { $gt: "" } });
    expect(res.status).toBe(400);
    expect(mockPrisma.assetReservation.create).not.toHaveBeenCalled();
  });

  it("answers 400 for a malformed date", async () => {
    const res = await postBody({ startDate: "tomorrow-ish" });
    expect(res.status).toBe(400);
  });

  it("answers 400 for an unknown status or a bad asset id in the list query", async () => {
    vi.mocked(requirePermission).mockResolvedValue(admin as never);
    for (const query of ["status=bogus", "assetId=nope"]) {
      const res = await GET(
        createMockRequest(`/api/asset/reservations?${query}`) as NextRequest,
      );
      expect(res.status).toBe(400);
    }
    expect(mockPrisma.assetReservation.findMany).not.toHaveBeenCalled();
  });

  it("answers 400 for a non-uuid id or object notes on update", async () => {
    expect((await put({ id: "nope", status: "cancelled" })).status).toBe(400);
    expect((await put({ status: "cancelled", notes: { a: 1 } })).status).toBe(
      400,
    );
  });
});

describe("POST /api/asset/reservations: dates", () => {
  it("locks the asset, then checks overlap against pending and approved by whole calendar days", async () => {
    const res = await reserve("2031-12-01T00:00:00Z", "2031-12-03T00:00:00Z");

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
        startDate: { lt: new Date("2031-12-04T00:00:00Z") },
        endDate: { gte: new Date("2031-12-01T00:00:00Z") },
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

    const res = await reserve("2031-12-02T00:00:00Z", "2031-12-04T00:00:00Z");

    expect(res.status).toBe(409);
    expect(mockPrisma.assetReservation.create).not.toHaveBeenCalled();
  });

  it("answers 404 when the lock finds no asset", async () => {
    vi.mocked(lockItem).mockResolvedValue(false);
    const res = await reserve("2031-12-01T00:00:00Z", "2031-12-03T00:00:00Z");
    expect(res.status).toBe(404);
  });

  it("lets one of two concurrent creates win and accepts the day after", async () => {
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
      where: { startDate: { lt: Date }; endDate: { gte: Date } };
    }) => {
      const hit = rows.find(
        (row) =>
          row.start < args.where.startDate.lt.getTime() &&
          row.end >= args.where.endDate.gte.getTime(),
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
      reserve("2031-12-01T00:00:00Z", "2031-12-03T00:00:00Z"),
      reserve("2031-12-02T00:00:00Z", "2031-12-04T00:00:00Z"),
    ]);
    expect([first.status, second.status].sort()).toEqual([201, 409]);

    // The last day is part of the booking, so the next one starts a day later.
    expect((await reserve("2031-12-03", "2031-12-05")).status).toBe(409);
    expect((await reserve("2031-12-04", "2031-12-05")).status).toBe(201);
  });

  it("accepts a booking of a single day", async () => {
    const res = await reserve("2031-12-01", "2031-12-01");
    expect(res.status).toBe(201);
    expect(mockPrisma.assetReservation.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          startDate: new Date("2031-12-01T00:00:00Z"),
          endDate: new Date("2031-12-01T00:00:00Z"),
        }),
      }),
    );
  });

  it("refuses an end before the start", async () => {
    const res = await reserve("2031-12-02", "2031-12-01");
    const { body } = await parseResponse<{ error: string }>(res);
    expect(res.status).toBe(400);
    expect(body.error).toBe("End date must not be before start date");
  });

  it.each([
    ["2020-01-01", "2020-01-05"],
    ["2020-01-01", "2031-12-05"],
  ])("refuses the past period %s to %s", async (start, end) => {
    const res = await reserve(start, end);
    const { body } = await parseResponse<{ error: string }>(res);
    expect(res.status).toBe(400);
    expect(body.error).toBe("Reservation dates must not be in the past");
    expect(mockPrisma.assetReservation.create).not.toHaveBeenCalled();
  });

  it("accepts a booking for today", async () => {
    const today = new Date().toISOString().slice(0, 10);
    expect((await reserve(today, today)).status).toBe(201);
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
        id: { not: "aaaaaaaa-0000-4000-8000-000000000001" },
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

describe("PUT /api/asset/reservations: cancelling", () => {
  it("hands the cancellation to the notifications", async () => {
    vi.mocked(requireApiAuth).mockResolvedValue({
      ...admin,
      name: "Ann Admin",
    } as never);
    mockPrisma.assetReservation.findUnique.mockResolvedValue(
      stored("approved") as never,
    );
    mockPrisma.assetReservation.update.mockResolvedValue({
      ...created,
      user: {
        userid: "owner-1",
        firstname: "Ada",
        lastname: "Lovelace",
        email: "ada@example.com",
      },
    } as never);

    const res = await put({ status: "cancelled" });

    expect(res.status).toBe(200);
    expect((await res.json()).user).toEqual({
      userid: "owner-1",
      firstname: "Ada",
      lastname: "Lovelace",
    });
    expect(notifyReservationCancelled).toHaveBeenCalledWith(
      expect.objectContaining({
        owner: {
          userid: "owner-1",
          email: "ada@example.com",
          name: "Ada Lovelace",
        },
        cancelledBy: { userid: "admin-1", name: "Ann Admin" },
        wasApproved: true,
        organizationId: ORG,
      }),
    );
  });
});

describe("GET /api/asset/reservations: visibility", () => {
  const list = () =>
    GET(createMockRequest("/api/asset/reservations") as NextRequest);

  it("requires reservation:view", async () => {
    vi.mocked(requirePermission).mockRejectedValue(
      new ForbiddenError("insufficient_permission", "Forbidden"),
    );
    const res = await list();
    expect(res.status).toBe(403);
    expect(requirePermission).toHaveBeenCalledWith("reservation:view");
  });

  it("shows a standard user only their own reservations", async () => {
    await list();
    expect(mockPrisma.assetReservation.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ userId: "owner-1" }),
      }),
    );
  });

  it("shows an approver everybody's reservations of the organization", async () => {
    vi.mocked(requirePermission).mockResolvedValue(admin as never);
    await list();
    const where = mockPrisma.assetReservation.findMany.mock.calls[0][0]?.where;
    expect(where).not.toHaveProperty("userId");
    expect(where).toHaveProperty("asset", { organizationId: ORG });
  });

  it("shows an approver only their own when asked for them", async () => {
    vi.mocked(requirePermission).mockResolvedValue(admin as never);
    await GET(
      createMockRequest("/api/asset/reservations?mine=true") as NextRequest,
    );
    const where = mockPrisma.assetReservation.findMany.mock.calls[0][0]?.where;
    expect(where).toHaveProperty("userId", "admin-1");
  });
});

describe("POST /api/asset/reservations: gates and records", () => {
  it("requires reservation:create", async () => {
    vi.mocked(requirePermission).mockRejectedValue(
      new ForbiddenError("insufficient_permission", "Forbidden"),
    );
    const res = await reserve("2026-12-01T00:00:00Z", "2026-12-03T00:00:00Z");
    expect(res.status).toBe(403);
    expect(requirePermission).toHaveBeenCalledWith("reservation:create");
    expect(mockPrisma.assetReservation.create).not.toHaveBeenCalled();
  });

  it("refuses an asset that is not requestable", async () => {
    mockPrisma.asset.findFirst.mockResolvedValue({
      assetid: ASSET,
      requestable: false,
    } as never);
    const res = await reserve("2026-12-01T00:00:00Z", "2026-12-03T00:00:00Z");
    expect(res.status).toBe(400);
    expect(mockPrisma.assetReservation.create).not.toHaveBeenCalled();
  });

  it("writes an audit entry and fires the webhook on create", async () => {
    mockPrisma.asset.findFirst.mockResolvedValue({
      assetid: ASSET,
      requestable: true,
      organizationId: ORG,
    } as never);
    const res = await reserve("2031-12-01T00:00:00Z", "2031-12-03T00:00:00Z");
    expect(res.status).toBe(201);
    expect(createAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "REQUEST",
        entity: "AssetReservation",
        entityId: "res-new",
      }),
    );
    expect(triggerWebhook).toHaveBeenCalledWith(
      "asset.reserved",
      expect.anything(),
      ORG,
    );
  });
});

describe("PUT /api/asset/reservations: audit and webhook", () => {
  it("records approval and fires asset.reservation_approved", async () => {
    vi.mocked(requireApiAuth).mockResolvedValue(admin as never);
    mockPrisma.assetReservation.findUnique.mockResolvedValue(
      stored("pending") as never,
    );
    await put({ status: "approved" });
    expect(createAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "APPROVE",
        entity: "AssetReservation",
      }),
    );
    expect(triggerWebhook).toHaveBeenCalledWith(
      "asset.reservation_approved",
      expect.anything(),
      ORG,
    );
  });

  it.each([
    ["rejected", "pending", "REJECT"],
    ["cancelled", "pending", "UPDATE"],
    ["completed", "approved", "UPDATE"],
  ])("records %s as %s", async (to, from, action) => {
    vi.mocked(requireApiAuth).mockResolvedValue(admin as never);
    mockPrisma.assetReservation.findUnique.mockResolvedValue(
      stored(from) as never,
    );
    await put({ status: to });
    expect(createAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action }),
    );
    expect(triggerWebhook).not.toHaveBeenCalled();
  });

  it("lets the owner cancel their own reservation", async () => {
    mockPrisma.assetReservation.findUnique.mockResolvedValue(
      stored("pending") as never,
    );
    expect((await put({ status: "cancelled" })).status).toBe(200);
  });
});

describe("reservations: who and what can be booked", () => {
  const retired = {
    assetid: ASSET,
    requestable: true,
    statusType: { statustypename: "Retired" },
  };

  it("refuses a new booking for a retired asset", async () => {
    mockPrisma.asset.findFirst.mockResolvedValue(retired as never);
    const res = await reserve("2031-12-01", "2031-12-02");
    const { body } = await parseResponse<{ error: string }>(res);
    expect(res.status).toBe(409);
    expect(body.error).toBe(
      "This asset cannot be reserved in its current status",
    );
    expect(mockPrisma.assetReservation.create).not.toHaveBeenCalled();
  });

  it("refuses to approve a booking of an asset retired meanwhile", async () => {
    vi.mocked(requireApiAuth).mockResolvedValue(admin as never);
    mockPrisma.asset.findFirst.mockResolvedValue(retired as never);
    mockPrisma.assetReservation.findUnique.mockResolvedValue(
      stored("pending") as never,
    );
    expect((await put({ status: "approved" })).status).toBe(409);
    expect(mockPrisma.assetReservation.update).not.toHaveBeenCalled();
  });

  it("refuses to approve a booking of a deactivated user", async () => {
    vi.mocked(requireApiAuth).mockResolvedValue(admin as never);
    mockPrisma.user.findFirst.mockResolvedValue({ isActive: false } as never);
    mockPrisma.assetReservation.findUnique.mockResolvedValue(
      stored("pending") as never,
    );
    const res = await put({ status: "approved" });
    const { body } = await parseResponse<{ error: string }>(res);
    expect(res.status).toBe(409);
    expect(body.error).toBe("Target user is deactivated");
    expect(mockPrisma.assetReservation.update).not.toHaveBeenCalled();
  });
});

describe("reservations: the right to request items", () => {
  it("refuses a booking without it", async () => {
    vi.mocked(requirePermission).mockResolvedValue({
      ...owner,
      canRequest: false,
    } as never);
    const res = await reserve("2031-12-01", "2031-12-02");
    expect(res.status).toBe(403);
    expect(mockPrisma.assetReservation.create).not.toHaveBeenCalled();
  });
});

describe("reservations: deciding your own", () => {
  it.each(["approved", "rejected"])(
    "refuses an approver to set %s",
    async (to) => {
      vi.mocked(requireApiAuth).mockResolvedValue({
        ...owner,
        id: "manager-1",
      } as never);
      mockPrisma.assetReservation.findUnique.mockResolvedValue({
        ...stored("pending"),
        userId: "manager-1",
      } as never);

      const res = await put({ status: to });

      expect(res.status).toBe(403);
      expect(mockPrisma.assetReservation.update).not.toHaveBeenCalled();
    },
  );
});
