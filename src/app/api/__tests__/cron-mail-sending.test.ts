import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/logger");
vi.mock("@/lib/prisma");
vi.mock("@/lib/cron-auth", () => ({ isValidCronAuth: vi.fn(() => true) }));
vi.mock("@/lib/email", () => ({ processEmailQueue: vi.fn() }));
vi.mock("@/lib/access-expiry", () => ({
  processAccessExpiry: vi.fn().mockResolvedValue({}),
}));
vi.mock("@/lib/scheduled-reports", () => ({
  processScheduledReports: vi.fn().mockResolvedValue({}),
}));
vi.mock("@/lib/overdue-checkouts", () => ({
  notifyOverdueCheckouts: vi.fn().mockResolvedValue(0),
}));

import { GET as accessExpiry } from "@/app/api/cron/access-expiry/route";
import { GET as overdueReturns } from "@/app/api/cron/overdue-returns/route";
import { GET as scheduledReports } from "@/app/api/cron/scheduled-reports/route";
import prisma from "@/lib/prisma";
import { processEmailQueue } from "@/lib/email";

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(prisma.itemRequest.findMany).mockResolvedValue([]);
});

describe.each([
  ["access-expiry", accessExpiry],
  ["overdue-returns", overdueReturns],
  ["scheduled-reports", scheduledReports],
])("GET /api/cron/%s", (path, run) => {
  it("sends the mails it queued", async () => {
    const before = Date.now();

    const res = await run(
      new NextRequest(`http://localhost:3000/api/cron/${path}`),
    );

    expect(res.status).toBe(200);
    expect(processEmailQueue).toHaveBeenCalledWith({
      queuedSince: expect.any(Number),
    });
    const [options] = vi.mocked(processEmailQueue).mock.calls[0];
    expect(options?.queuedSince).toBeGreaterThanOrEqual(before);
  });
});
