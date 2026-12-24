import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("@/lib/prisma");
vi.mock("@/lib/logger");

const send = vi.fn();
vi.mock("@/lib/email/providers", () => ({
  createEmailProvider: vi.fn(() => ({ send })),
}));

import { processEmailQueue } from "@/lib/email/service";
import prisma from "@/lib/prisma";

const mockPrisma = vi.mocked(prisma, true);

function queued(id: string) {
  return {
    id,
    recipient: `${id}@example.com`,
    subject: "s",
    body: "b",
    type: "t",
    attempts: 0,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("EMAIL_PROVIDER", "brevo");
  vi.stubEnv("EMAIL_FROM", "noreply@example.com");
  send.mockResolvedValue({ success: true });
  mockPrisma.notification_queue.updateMany.mockResolvedValue({
    count: 1,
  } as never);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("processEmailQueue", () => {
  it("keeps draining batches until the queue is empty", async () => {
    mockPrisma.notification_queue.findMany
      .mockResolvedValueOnce([queued("a"), queued("b")] as never)
      .mockResolvedValueOnce([queued("c")] as never);

    const result = await processEmailQueue({ batchSize: 2 });

    expect(result).toEqual({ processed: 3, succeeded: 3, failed: 0 });
    expect(mockPrisma.notification_queue.findMany).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenCalledTimes(3);
  });

  it("does not pick an email up twice within one run", async () => {
    send.mockResolvedValue({ success: false, error: "boom" });
    mockPrisma.notification_queue.findMany
      .mockResolvedValueOnce([queued("a"), queued("b")] as never)
      .mockResolvedValueOnce([] as never);

    await processEmailQueue({ batchSize: 2 });

    const secondWhere = mockPrisma.notification_queue.findMany.mock.calls[1][0]
      ?.where as { id: { notIn: string[] } };
    expect(secondWhere.id.notIn).toEqual(["a", "b"]);
  });

  it("sends only what was queued since a run started", async () => {
    mockPrisma.notification_queue.findMany.mockResolvedValue([] as never);
    const startedAt = Date.now();

    await processEmailQueue({ queuedSince: startedAt });

    expect(mockPrisma.notification_queue.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          createdAt: { gte: new Date(startedAt) },
        }),
      }),
    );
  });

  it("counts the time a run already took against its budget", async () => {
    mockPrisma.notification_queue.findMany.mockResolvedValue([
      queued("a"),
    ] as never);

    await processEmailQueue({ queuedSince: Date.now() - 60_000 });

    expect(send).not.toHaveBeenCalled();
  });

  it("sends nothing once the deadline has passed", async () => {
    mockPrisma.notification_queue.findMany.mockResolvedValue([
      queued("a"),
      queued("b"),
    ] as never);

    const result = await processEmailQueue({
      batchSize: 2,
      deadline: Date.now() - 1,
    });

    expect(result).toEqual({ processed: 0, succeeded: 0, failed: 0 });
    expect(send).not.toHaveBeenCalled();
  });

  it("checks the deadline before each email, not only between batches", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-11-03T10:00:00Z"));
      const deadline = Date.now() + 1000;
      mockPrisma.notification_queue.findMany.mockResolvedValue([
        queued("a"),
        queued("b"),
        queued("c"),
      ] as never);
      // The first send eats the remaining budget.
      send.mockImplementationOnce(async () => {
        vi.setSystemTime(deadline + 1);
        return { success: true };
      });

      const result = await processEmailQueue({ batchSize: 3, deadline });

      expect(result).toEqual({ processed: 1, succeeded: 1, failed: 0 });
      expect(send).toHaveBeenCalledTimes(1);
      expect(mockPrisma.notification_queue.findMany).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("sends more than ten emails per run by default", async () => {
    const batch = Array.from({ length: 25 }, (_, i) => queued(`e${i}`));
    mockPrisma.notification_queue.findMany
      .mockResolvedValueOnce(batch as never)
      .mockResolvedValueOnce([] as never);

    const result = await processEmailQueue();

    expect(result.processed).toBe(25);
    expect(mockPrisma.notification_queue.findMany.mock.calls[0][0]?.take).toBe(
      25,
    );
  });
});

describe("processEmailQueue claiming", () => {
  it("claims a row with a conditional pending -> sending update before sending", async () => {
    mockPrisma.notification_queue.findMany
      .mockResolvedValueOnce([queued("a")] as never)
      .mockResolvedValueOnce([] as never);

    await processEmailQueue({ batchSize: 1 });

    expect(mockPrisma.notification_queue.updateMany).toHaveBeenCalledWith({
      where: { id: "a", status: "pending" },
      data: { status: "sending", claimedAt: expect.any(Date) },
    });
    const claimOrder =
      mockPrisma.notification_queue.updateMany.mock.invocationCallOrder.at(-1)!;
    expect(claimOrder).toBeLessThan(send.mock.invocationCallOrder[0]);
  });

  it("sends a row once even when two processors run at the same time", async () => {
    // Both processors read the same pending row; only one claim can win.
    mockPrisma.notification_queue.findMany.mockResolvedValue([
      queued("a"),
    ] as never);
    let claims = 0;
    mockPrisma.notification_queue.updateMany.mockImplementation((async (args: {
      where: { status: string };
    }) =>
      args.where.status === "pending"
        ? { count: claims++ === 0 ? 1 : 0 }
        : { count: 0 }) as never);

    const [first, second] = await Promise.all([
      processEmailQueue({ batchSize: 5 }),
      processEmailQueue({ batchSize: 5 }),
    ]);

    expect(send).toHaveBeenCalledTimes(1);
    expect(first.succeeded + second.succeeded).toBe(1);
    expect(first.processed + second.processed).toBe(1);
  });

  it("marks the claimed row sent on success", async () => {
    mockPrisma.notification_queue.findMany
      .mockResolvedValueOnce([queued("a")] as never)
      .mockResolvedValueOnce([] as never);

    await processEmailQueue({ batchSize: 1 });

    expect(mockPrisma.notification_queue.update).toHaveBeenCalledWith({
      where: { id: "a" },
      data: expect.objectContaining({ status: "sent" }),
    });
  });

  it("puts a failed row back to pending with one more attempt", async () => {
    send.mockResolvedValue({ success: false, error: "boom" });
    mockPrisma.notification_queue.findMany
      .mockResolvedValueOnce([{ ...queued("a"), attempts: 1 }] as never)
      .mockResolvedValueOnce([] as never);

    const result = await processEmailQueue({ batchSize: 1 });

    expect(result.failed).toBe(1);
    expect(mockPrisma.notification_queue.update).toHaveBeenCalledWith({
      where: { id: "a" },
      data: { attempts: 2, lastError: "boom", status: "pending" },
    });
  });

  it("marks a row failed after the third attempt", async () => {
    send.mockResolvedValue({ success: false, error: "boom" });
    mockPrisma.notification_queue.findMany
      .mockResolvedValueOnce([{ ...queued("a"), attempts: 2 }] as never)
      .mockResolvedValueOnce([] as never);

    await processEmailQueue({ batchSize: 1 });

    expect(mockPrisma.notification_queue.update).toHaveBeenCalledWith({
      where: { id: "a" },
      data: { attempts: 3, lastError: "boom", status: "failed" },
    });
  });
});

describe("processEmailQueue ids filter", () => {
  it("only looks at the given ids", async () => {
    mockPrisma.notification_queue.findMany.mockResolvedValue([] as never);

    await processEmailQueue({ ids: ["a", "b"] });

    const where = mockPrisma.notification_queue.findMany.mock.calls[0][0]
      ?.where as Record<string, unknown>;
    expect(where.id).toEqual({ in: ["a", "b"] });
    expect(where.status).toBe("pending");
  });

  it("keeps the ids filter while excluding already attempted rows", async () => {
    mockPrisma.notification_queue.findMany
      .mockResolvedValueOnce([queued("a"), queued("b")] as never)
      .mockResolvedValueOnce([] as never);

    await processEmailQueue({ ids: ["a", "b", "c"], batchSize: 2 });

    const second = mockPrisma.notification_queue.findMany.mock.calls[1][0]
      ?.where as { id: { in: string[]; notIn: string[] } };
    expect(second.id.in).toEqual(["a", "b", "c"]);
    expect(second.id.notIn).toEqual(["a", "b"]);
  });

  it("does nothing for an empty list", async () => {
    const result = await processEmailQueue({ ids: [] });

    expect(result).toEqual({ processed: 0, succeeded: 0, failed: 0 });
    expect(mockPrisma.notification_queue.findMany).not.toHaveBeenCalled();
  });
});

describe("processEmailQueue stale claims", () => {
  it("retries rows stuck in sending for more than 10 minutes", async () => {
    mockPrisma.notification_queue.findMany.mockResolvedValue([] as never);
    const before = Date.now();

    await processEmailQueue();
    const after = Date.now();

    const calls = mockPrisma.notification_queue.updateMany.mock.calls.map(
      (c) => c[0],
    );
    const failing = calls[0] as {
      where: { status: string; claimedAt: { lt: Date }; attempts?: unknown };
      data: Record<string, unknown>;
    };
    const retrying = calls[1] as typeof failing;

    expect(failing.where.status).toBe("sending");
    expect(failing.where.attempts).toEqual({ gte: 2 });
    expect(failing.data).toMatchObject({
      status: "failed",
      attempts: { increment: 1 },
    });
    expect(retrying.where.status).toBe("sending");
    expect(retrying.where.attempts).toEqual({ lt: 2 });
    expect(retrying.data).toMatchObject({
      status: "pending",
      attempts: { increment: 1 },
    });

    // Only claims older than 10 minutes are touched, never fresh ones.
    const cutoff = retrying.where.claimedAt.lt.getTime();
    expect(cutoff).toBeGreaterThanOrEqual(before - 10 * 60 * 1000);
    expect(cutoff).toBeLessThanOrEqual(after - 10 * 60 * 1000);
    expect(failing.where.claimedAt.lt.getTime()).toBe(cutoff);
  });

  it("records when a row is claimed", async () => {
    mockPrisma.notification_queue.findMany
      .mockResolvedValueOnce([queued("a")] as never)
      .mockResolvedValueOnce([] as never);

    await processEmailQueue({ batchSize: 1 });

    const claim = mockPrisma.notification_queue.updateMany.mock.calls.find(
      (c) => c[0]?.where?.status === "pending",
    )?.[0];
    expect(claim?.data).toEqual({
      status: "sending",
      claimedAt: expect.any(Date),
    });
  });
});
