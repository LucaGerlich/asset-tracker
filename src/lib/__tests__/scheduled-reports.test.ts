import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("@/lib/prisma");
vi.mock("@/lib/logger");
vi.mock("@/lib/email", () => ({ queueEmail: vi.fn() }));
vi.mock("@/lib/url", () => ({ getBaseUrl: () => "https://app.example.com" }));

import {
  computeNextRunAt,
  processScheduledReports,
} from "@/lib/scheduled-reports";
import prisma from "@/lib/prisma";
import { queueEmail } from "@/lib/email";

const mockPrisma = vi.mocked(prisma, true);
const mockQueueEmail = vi.mocked(queueEmail);

function schedule(scheduleOrg: string | null, userOrg: string | null) {
  return {
    id: "sched-1",
    userId: "user-1",
    organizationId: scheduleOrg,
    reportType: "assets",
    frequency: "weekly",
    format: "csv",
    isActive: true,
    user: {
      userid: "user-1",
      firstname: "Jane",
      lastname: "Doe",
      email: "jane@example.com",
      isActive: true,
      organizationId: userOrg,
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockPrisma.reportSchedule.updateMany.mockResolvedValue({ count: 1 });
});

describe("overlapping runs of the job", () => {
  it("send one report per due day", async () => {
    let due = true;
    mockPrisma.reportSchedule.findMany.mockResolvedValue([
      schedule("org-a", "org-a"),
    ] as never);
    mockPrisma.reportSchedule.updateMany.mockImplementation((async () => {
      const count = due ? 1 : 0;
      due = false;
      return { count };
    }) as never);

    const results = await Promise.all([
      processScheduledReports(),
      processScheduledReports(),
    ]);

    expect(mockQueueEmail).toHaveBeenCalledTimes(1);
    expect(results.map((r) => r.processed).sort()).toEqual([0, 1]);
    expect(mockPrisma.reportSchedule.updateMany).toHaveBeenCalledWith({
      where: {
        id: "sched-1",
        isActive: true,
        nextRunAt: { lt: expect.any(Date) },
      },
      data: { nextRunAt: expect.any(Date) },
    });
  });
});

describe("processScheduledReports organization binding", () => {
  it("generates the report for a schedule in the user's current org", async () => {
    mockPrisma.reportSchedule.findMany.mockResolvedValue([
      schedule("org-a", "org-a"),
    ] as never);

    const result = await processScheduledReports();

    expect(result).toEqual({ processed: 1, succeeded: 1, failed: 0 });
    expect(mockQueueEmail).toHaveBeenCalledTimes(1);
  });

  it("links into the app instead of embedding the file as a data: URI", async () => {
    mockPrisma.reportSchedule.findMany.mockResolvedValue([
      schedule("org-a", "org-a"),
    ] as never);

    await processScheduledReports();

    const html = mockQueueEmail.mock.calls[0][4];
    expect(html).toContain('href="https://app.example.com/reports"');
    expect(html).not.toContain("data:");
    expect(html).not.toContain("base64");
  });

  it("deactivates and skips a schedule whose user moved to another org", async () => {
    mockPrisma.reportSchedule.findMany.mockResolvedValue([
      schedule("org-a", "org-b"),
    ] as never);

    const result = await processScheduledReports();

    expect(result.succeeded).toBe(0);
    expect(mockQueueEmail).not.toHaveBeenCalled();
    expect(mockPrisma.reportSchedule.update).toHaveBeenCalledWith({
      where: { id: "sched-1" },
      data: { isActive: false },
    });
  });

  it("skips a schedule whose user has no organization any more", async () => {
    mockPrisma.reportSchedule.findMany.mockResolvedValue([
      schedule("org-a", null),
    ] as never);

    await processScheduledReports();

    expect(mockQueueEmail).not.toHaveBeenCalled();
  });
});

describe("subscriptions run on calendar days (UTC)", () => {
  interface Row {
    frequency: string;
    nextRunAt: Date;
    anchorDate?: Date;
  }

  /** Runs the job once a time and returns the days it sent the report on. */
  async function sendsOn(row: Row, runs: string[]): Promise<string[]> {
    const state = { ...row };
    const sent: string[] = [];
    mockPrisma.reportSchedule.findMany.mockImplementation((async (args: {
      where: { nextRunAt: { lt: Date } };
    }) =>
      state.nextRunAt < args.where.nextRunAt.lt
        ? [{ ...schedule("org-a", "org-a"), ...state }]
        : []) as never);
    mockPrisma.reportSchedule.updateMany.mockImplementation((async (args: {
      data: { nextRunAt: Date };
    }) => {
      state.nextRunAt = args.data.nextRunAt;
      return { count: 1 };
    }) as never);

    for (const run of runs) {
      vi.setSystemTime(new Date(run));
      const before = mockQueueEmail.mock.calls.length;
      await processScheduledReports();
      if (mockQueueEmail.mock.calls.length > before) {
        sent.push(run.slice(0, 10));
      }
    }
    return sent;
  }

  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const RUNS = [
    "2026-03-02T07:00:00.400Z",
    "2026-03-03T06:59:30Z",
    "2026-03-03T07:30:00Z",
    "2026-03-04T07:00:00Z",
  ];

  it("sends a daily report once on every run day", async () => {
    const row = {
      frequency: "daily",
      nextRunAt: computeNextRunAt("daily", new Date("2026-03-01T15:20:00Z")),
    };

    expect(await sendsOn(row, RUNS)).toEqual([
      "2026-03-02",
      "2026-03-03",
      "2026-03-04",
    ]);
  });

  it("takes a time of day stored earlier as that day", async () => {
    const row = {
      frequency: "daily",
      nextRunAt: new Date("2026-03-02T15:20:00Z"),
    };

    expect(await sendsOn(row, RUNS.slice(0, 1))).toEqual(["2026-03-02"]);
  });

  it("sends a weekly report on the same weekday, once after an outage", async () => {
    const row = { frequency: "weekly", nextRunAt: new Date("2026-03-02") };

    expect(
      await sendsOn(row, [
        "2026-03-02T07:00:00Z",
        "2026-03-08T07:00:00Z",
        "2026-03-09T06:00:00Z",
        // Down on the 16th and 23rd.
        "2026-03-26T07:00:00Z",
        "2026-03-27T07:00:00Z",
        "2026-03-30T07:00:00Z",
      ]),
    ).toEqual(["2026-03-02", "2026-03-09", "2026-03-26", "2026-03-30"]);
  });

  it("sends a monthly report once a month, also from the 31st", async () => {
    const row = { frequency: "monthly", nextRunAt: new Date("2026-01-31") };

    expect(
      await sendsOn(row, [
        "2026-01-31T07:00:00Z",
        "2026-02-27T07:00:00Z",
        "2026-02-28T07:00:00Z",
        "2026-03-27T07:00:00Z",
        "2026-03-28T07:00:00Z",
      ]),
    ).toEqual(["2026-01-31", "2026-02-28", "2026-03-28"]);
  });

  it("returns a monthly report to its own day after a short month", async () => {
    const row = {
      frequency: "monthly",
      nextRunAt: new Date("2026-11-30"),
      anchorDate: new Date("2026-10-31T15:00:00Z"),
    };

    expect(
      await sendsOn(row, [
        "2026-11-30T07:00:00Z",
        "2026-12-30T07:00:00Z",
        "2026-12-31T07:00:00Z",
      ]),
    ).toEqual(["2026-11-30", "2026-12-31"]);
  });
});
