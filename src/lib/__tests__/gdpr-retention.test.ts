import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("@/lib/prisma", () => ({
  default: {
    audit_logs: {
      deleteMany: vi.fn(),
    },
  },
}));

vi.mock("@/lib/gdpr-settings", () => ({
  getGDPRSettings: vi.fn(),
}));

vi.mock("@/lib/logger", () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

import prisma from "@/lib/prisma";
import { logger } from "@/lib/logger";
import { getGDPRSettings } from "@/lib/gdpr-settings";
import { purgeExpiredAuditLogs } from "../gdpr-retention";

describe("purgeExpiredAuditLogs", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-03-01T00:00:00Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("deletes audit logs older than retention period", async () => {
    vi.mocked(getGDPRSettings).mockResolvedValue({
      auditLogRetentionDays: 365,
      updatedAt: null,
      legacyUnapplied: false,
    });
    vi.mocked(prisma.audit_logs.deleteMany).mockResolvedValue({ count: 42 });

    const result = await purgeExpiredAuditLogs();

    expect(result).toBe(42);
    expect(prisma.audit_logs.deleteMany).toHaveBeenCalledWith({
      where: {
        createdAt: {
          lt: new Date("2025-03-01T00:00:00Z"),
        },
      },
    });
  });

  it("uses custom retention period from settings", async () => {
    vi.mocked(getGDPRSettings).mockResolvedValue({
      auditLogRetentionDays: 30,
      updatedAt: null,
      legacyUnapplied: false,
    });
    vi.mocked(prisma.audit_logs.deleteMany).mockResolvedValue({ count: 5 });

    const result = await purgeExpiredAuditLogs();

    expect(result).toBe(5);
    expect(prisma.audit_logs.deleteMany).toHaveBeenCalledWith({
      where: {
        createdAt: {
          lt: new Date("2026-01-30T00:00:00Z"),
        },
      },
    });
  });

  it("returns 0 when no logs to purge", async () => {
    vi.mocked(getGDPRSettings).mockResolvedValue({
      auditLogRetentionDays: 365,
      updatedAt: null,
      legacyUnapplied: false,
    });
    vi.mocked(prisma.audit_logs.deleteMany).mockResolvedValue({ count: 0 });

    const result = await purgeExpiredAuditLogs();
    expect(result).toBe(0);
  });

  it("skips the purge and warns when a legacy value could not be applied", async () => {
    vi.mocked(getGDPRSettings).mockResolvedValue({
      auditLogRetentionDays: 365,
      updatedAt: null,
      legacyUnapplied: true,
    });

    expect(await purgeExpiredAuditLogs()).toBe(0);
    expect(prisma.audit_logs.deleteMany).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });
});
