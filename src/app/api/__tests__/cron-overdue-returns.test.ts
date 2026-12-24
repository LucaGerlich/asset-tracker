import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/prisma");
vi.mock("@/lib/logger");
vi.mock("@/lib/email", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/email")>()),
  processEmailQueue: vi.fn(),
}));
vi.mock("@/lib/cron-auth", () => ({ isValidCronAuth: vi.fn(() => true) }));

import { GET } from "@/app/api/cron/overdue-returns/route";
import prisma from "@/lib/prisma";
import { logger } from "@/lib/logger";

const mockPrisma = vi.mocked(prisma, true);

function cronRequest(): NextRequest {
  return new NextRequest("http://localhost:3000/api/cron/overdue-returns", {
    headers: { authorization: "Bearer secret" },
  });
}

function overdueRequest(
  id: string,
  organizationId: string | null = "org-1",
  userid = `user-${id}`,
) {
  return {
    id,
    entityType: "asset",
    entityId: `asset-${id}`,
    endDate: new Date("2026-01-01"),
    user: {
      userid,
      firstname: "Jane",
      lastname: "Doe",
      email: `${userid}@example.com`,
      organizationId,
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockPrisma.userAssets.findFirst.mockResolvedValue({ id: "ua" } as never);
  mockPrisma.itemRequest.updateMany.mockResolvedValue({ count: 1 } as never);
  mockPrisma.asset.findUnique.mockResolvedValue({
    assetname: "Laptop",
  } as never);
  mockPrisma.assetCheckout.findMany.mockResolvedValue([]);
  mockPrisma.user.findMany.mockResolvedValue([
    { userid: "admin-1", email: "admin@example.com" },
  ] as never);
});

describe("GET /api/cron/overdue-returns", () => {
  it("queues the user and admin mails and records when", async () => {
    mockPrisma.itemRequest.findMany.mockResolvedValue([
      overdueRequest("1"),
    ] as never);

    const res = await GET(cronRequest());

    expect(await res.json()).toMatchObject({ overdueCount: 1, notified: 1 });
    const types = mockPrisma.notification_queue.create.mock.calls.map(
      (call) => call[0].data.type,
    );
    expect(types).toEqual(["overdue_return", "overdue_return_admin"]);
    // The request stays "approved": it can still be returned.
    expect(mockPrisma.itemRequest.updateMany).toHaveBeenCalledWith({
      where: { id: "1", status: "approved", overdueNotifiedAt: null },
      data: { overdueNotifiedAt: expect.any(Date) },
    });
  });

  it("looks for unannounced loans that ended before today, consumables aside", async () => {
    mockPrisma.itemRequest.findMany.mockResolvedValue([]);
    await GET(cronRequest());
    const where = mockPrisma.itemRequest.findMany.mock.calls[0][0]?.where;
    expect(where).toEqual({
      status: "approved",
      entityType: { not: "consumable" },
      endDate: { lt: expect.any(Date) },
      returnedAt: null,
      overdueNotifiedAt: null,
    });
    const before = (where?.endDate as { lt: Date }).lt;
    expect(before.toISOString().slice(11)).toBe("00:00:00.000Z");
  });

  it("queues nothing when another run recorded it first", async () => {
    mockPrisma.itemRequest.findMany.mockResolvedValue([
      overdueRequest("1"),
    ] as never);
    mockPrisma.itemRequest.updateMany.mockResolvedValue({ count: 0 } as never);
    const res = await GET(cronRequest());
    expect(await res.json()).toMatchObject({ notified: 0 });
    expect(mockPrisma.notification_queue.create).not.toHaveBeenCalled();
  });

  it("closes a request whose item the person no longer holds", async () => {
    mockPrisma.itemRequest.findMany.mockResolvedValue([
      overdueRequest("1"),
    ] as never);
    mockPrisma.userAssets.findFirst.mockResolvedValue(null);
    const res = await GET(cronRequest());
    expect(await res.json()).toMatchObject({ notified: 0 });
    expect(mockPrisma.notification_queue.create).not.toHaveBeenCalled();
    expect(mockPrisma.itemRequest.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: "returned" }),
      }),
    );
  });

  it("notifies only active admins of the requester's own organization", async () => {
    mockPrisma.itemRequest.findMany.mockResolvedValue([
      overdueRequest("1", "org-1"),
    ] as never);

    await GET(cronRequest());

    expect(mockPrisma.user.findMany.mock.calls[0][0]?.where).toEqual({
      isadmin: true,
      isActive: true,
      organizationId: "org-1",
    });
  });

  it("notifies no admin when the requester has no organization", async () => {
    mockPrisma.itemRequest.findMany.mockResolvedValue([
      overdueRequest("1", null),
    ] as never);

    const res = await GET(cronRequest());

    expect(await res.json()).toMatchObject({ notified: 1 });
    expect(mockPrisma.user.findMany).not.toHaveBeenCalled();
    const types = mockPrisma.notification_queue.create.mock.calls.map(
      (call) => call[0].data.type,
    );
    // The borrower is still reminded; nobody else on the platform is told.
    expect(types).toEqual(["overdue_return"]);
    expect(mockPrisma.itemRequest.updateMany).toHaveBeenCalledTimes(1);
  });

  it("writes the notifications and the status change in one transaction", async () => {
    mockPrisma.itemRequest.findMany.mockResolvedValue([
      overdueRequest("1"),
    ] as never);

    await GET(cronRequest());

    expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it("keeps processing the remaining items when one item fails", async () => {
    mockPrisma.itemRequest.findMany.mockResolvedValue([
      overdueRequest("1"),
      overdueRequest("2"),
    ] as never);
    mockPrisma.$transaction.mockRejectedValueOnce(new Error("db down"));

    const res = await GET(cronRequest());

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ overdueCount: 2, notified: 1 });
    expect(mockPrisma.$transaction).toHaveBeenCalledTimes(2);
    expect(logger.error).toHaveBeenCalledWith(
      "Overdue returns: item failed",
      expect.objectContaining({ requestId: "1" }),
    );
  });

  it("also scans checked-out assets and reports the mails queued", async () => {
    mockPrisma.itemRequest.findMany.mockResolvedValue([]);
    mockPrisma.assetCheckout.findMany.mockResolvedValue([]);

    const res = await GET(cronRequest());

    expect(mockPrisma.assetCheckout.findMany).toHaveBeenCalledTimes(1);
    expect(await res.json()).toMatchObject({ overdueCheckoutMails: 0 });
  });

  it("still answers when the checkout scan fails", async () => {
    mockPrisma.itemRequest.findMany.mockResolvedValue([]);
    mockPrisma.assetCheckout.findMany.mockRejectedValue(new Error("db down"));

    const res = await GET(cronRequest());

    expect(res.status).toBe(200);
    expect(logger.error).toHaveBeenCalledWith(
      "Overdue returns: checkout scan failed",
      expect.anything(),
    );
  });
});

describe("GET /api/cron/overdue-returns mail text", () => {
  it("shows item and person names as text in the body only", async () => {
    mockPrisma.asset.findUnique.mockResolvedValue({
      assetname: "<i>Laptop</i>",
    } as never);
    const request = overdueRequest("1");
    request.user.firstname = "Ann & Co";
    mockPrisma.itemRequest.findMany.mockResolvedValue([request] as never);

    await GET(cronRequest());

    const mails = mockPrisma.notification_queue.create.mock.calls.map(
      (call) => call[0].data,
    );
    for (const mail of mails) {
      expect(mail.subject).toContain("<i>Laptop</i>");
      expect(mail.body).toContain("&lt;i&gt;Laptop&lt;/i&gt;");
      expect(mail.body).not.toContain("<i>");
    }
    expect(mails[1].body).toContain("Ann &amp; Co");
  });
});
