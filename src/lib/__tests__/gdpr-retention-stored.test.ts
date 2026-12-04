import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("@/lib/prisma", () => ({
  default: {
    system_settings: { findUnique: vi.fn() },
    audit_logs: { deleteMany: vi.fn() },
  },
}));

import prisma from "@/lib/prisma";
import { purgeExpiredAuditLogs } from "../gdpr-retention";

describe("purgeExpiredAuditLogs with the stored setting", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-03-01T00:00:00Z"));
  });

  afterEach(() => vi.useRealTimers());

  it("uses the retention period stored in system_settings", async () => {
    vi.mocked(prisma.system_settings.findUnique).mockResolvedValue({
      settingValue: "60",
      updatedAt: new Date("2026-02-01T00:00:00Z"),
    } as never);
    vi.mocked(prisma.audit_logs.deleteMany).mockResolvedValue({ count: 3 });

    expect(await purgeExpiredAuditLogs()).toBe(3);
    expect(prisma.audit_logs.deleteMany).toHaveBeenCalledWith({
      where: { createdAt: { lt: new Date("2025-12-31T00:00:00Z") } },
    });
  });
});
