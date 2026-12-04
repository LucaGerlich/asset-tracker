import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/prisma", () => ({
  default: {
    system_settings: { findUnique: vi.fn(), upsert: vi.fn() },
  },
}));

import prisma from "@/lib/prisma";
import {
  AUDIT_LOG_RETENTION_KEY,
  getGDPRSettings,
  saveAuditLogRetentionDays,
} from "../gdpr-settings";

const row = (settingValue: string | null) =>
  ({ settingValue, updatedAt: new Date("2026-12-01T00:00:00Z") }) as never;

beforeEach(() => vi.clearAllMocks());

describe("getGDPRSettings", () => {
  it("reads the stored value from system_settings", async () => {
    vi.mocked(prisma.system_settings.findUnique).mockResolvedValue(row("90"));

    expect(await getGDPRSettings()).toEqual({
      auditLogRetentionDays: 90,
      updatedAt: "2026-12-01T00:00:00.000Z",
    });
    expect(prisma.system_settings.findUnique).toHaveBeenCalledWith({
      where: { settingKey: AUDIT_LOG_RETENTION_KEY },
    });
  });

  it("falls back to 365 days when nothing is stored", async () => {
    vi.mocked(prisma.system_settings.findUnique).mockResolvedValue(null);

    expect(await getGDPRSettings()).toEqual({
      auditLogRetentionDays: 365,
      updatedAt: null,
    });
  });

  it.each(["abc", "5", "99999", null])(
    "falls back to the default for the corrupt value %s",
    async (value) => {
      vi.mocked(prisma.system_settings.findUnique).mockResolvedValue(
        row(value),
      );

      expect((await getGDPRSettings()).auditLogRetentionDays).toBe(365);
    },
  );
});

describe("saveAuditLogRetentionDays", () => {
  it("upserts the value into system_settings", async () => {
    const saved = await saveAuditLogRetentionDays(120);

    expect(saved.auditLogRetentionDays).toBe(120);
    expect(prisma.system_settings.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { settingKey: AUDIT_LOG_RETENTION_KEY },
        update: expect.objectContaining({ settingValue: "120" }),
        create: expect.objectContaining({
          settingKey: AUDIT_LOG_RETENTION_KEY,
          settingValue: "120",
          category: "gdpr",
        }),
      }),
    );
  });

  it("refuses values outside 30 to 3650", async () => {
    await expect(saveAuditLogRetentionDays(10)).rejects.toThrow(RangeError);
    expect(prisma.system_settings.upsert).not.toHaveBeenCalled();
  });
});
