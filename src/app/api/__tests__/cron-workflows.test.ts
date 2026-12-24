import { describe, it, expect, vi, beforeEach } from "vitest";
import { createMockRequest } from "../../../../tests/setup/test-helpers";

vi.mock("@/lib/logger");
vi.mock("@/lib/cron-auth", () => ({ isValidCronAuth: () => true }));
vi.mock("@/lib/workflow-engine", () => ({
  runScheduledWorkflows: vi.fn().mockResolvedValue([]),
}));
vi.mock("@/lib/asset-events", () => ({
  dispatchAssetEvents: vi.fn().mockResolvedValue([]),
}));
vi.mock("@/lib/licence-expiry-events", () => ({
  announceExpiringLicences: vi.fn(),
}));
vi.mock("@/lib/email", () => ({ processEmailQueue: vi.fn() }));

import { GET, maxDuration } from "@/app/api/cron/workflows/route";
import { processEmailQueue } from "@/lib/email";
import { runScheduledWorkflows } from "@/lib/workflow-engine";

beforeEach(() => vi.clearAllMocks());

describe("GET /api/cron/workflows", () => {
  it("sends what its rules queued in the same run", async () => {
    const before = Date.now();

    const res = await GET(createMockRequest("/api/cron/workflows"));

    expect(res.status).toBe(200);
    const [options] = vi.mocked(processEmailQueue).mock.calls[0];
    expect(options?.queuedSince).toBeGreaterThanOrEqual(before);
    expect(
      vi.mocked(runScheduledWorkflows).mock.invocationCallOrder[0],
    ).toBeLessThan(vi.mocked(processEmailQueue).mock.invocationCallOrder[0]);
    expect(maxDuration).toBe(60);
  });
});
