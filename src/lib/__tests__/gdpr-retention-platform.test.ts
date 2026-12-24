import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma");

import prisma from "@/lib/prisma";
import { purgePlatformRecords } from "../gdpr-retention";

const mockPrisma = vi.mocked(prisma, true);

describe("purgePlatformRecords", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-29T00:00:00Z"));
  });

  afterEach(() => vi.useRealTimers());

  it("deletes records without an organization after 90 days, and no others", async () => {
    mockPrisma.$transaction.mockResolvedValue([
      { count: 1 },
      { count: 2 },
      { count: 3 },
    ] as never);

    expect(await purgePlatformRecords()).toBe(6);

    const old = { lt: new Date("2026-03-31T00:00:00Z") };
    expect(mockPrisma.notification_queue.deleteMany).toHaveBeenCalledWith({
      where: { userId: null, organizationId: null, createdAt: old },
    });
    expect(mockPrisma.ldapSyncLog.deleteMany).toHaveBeenCalledWith({
      where: { organizationId: null, createdAt: old },
    });
    expect(mockPrisma.webhookDelivery.deleteMany).toHaveBeenCalledWith({
      where: { webhook: { organizationId: null }, deliveredAt: old },
    });
  });
});
