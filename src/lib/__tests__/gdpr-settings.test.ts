import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/prisma", () => ({
  default: {
    system_settings: { findUnique: vi.fn(), upsert: vi.fn() },
  },
}));

vi.mock("fs/promises", () => ({ readFile: vi.fn() }));

import { readFile } from "fs/promises";
import prisma from "@/lib/prisma";
import {
  AUDIT_LOG_RETENTION_KEY,
  getGDPRSettings,
  saveAuditLogRetentionDays,
} from "../gdpr-settings";

const row = (settingValue: string | null) =>
  ({ settingValue, updatedAt: new Date("2026-12-01T00:00:00Z") }) as never;

const missingFile = () =>
  Object.assign(new Error("no such file"), { code: "ENOENT" });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(readFile).mockRejectedValue(missingFile());
});

describe("getGDPRSettings", () => {
  it("reads the stored value from system_settings", async () => {
    vi.mocked(prisma.system_settings.findUnique).mockResolvedValue(row("90"));

    expect(await getGDPRSettings()).toEqual({
      auditLogRetentionDays: 90,
      updatedAt: "2026-12-01T00:00:00.000Z",
      legacyUnapplied: false,
    });
    expect(readFile).not.toHaveBeenCalled();
    expect(prisma.system_settings.findUnique).toHaveBeenCalledWith({
      where: { settingKey: AUDIT_LOG_RETENTION_KEY },
    });
  });

  it("falls back to 365 days when neither the key nor the legacy file exists", async () => {
    vi.mocked(prisma.system_settings.findUnique).mockResolvedValue(null);

    expect(await getGDPRSettings()).toEqual({
      auditLogRetentionDays: 365,
      updatedAt: null,
      legacyUnapplied: false,
    });
    expect(prisma.system_settings.upsert).not.toHaveBeenCalled();
  });

  it("carries a valid legacy file value over into system_settings", async () => {
    vi.mocked(prisma.system_settings.findUnique).mockResolvedValue(null);
    vi.mocked(readFile).mockResolvedValue(
      JSON.stringify({ auditLogRetentionDays: 730, updatedAt: null }),
    );

    const settings = await getGDPRSettings();

    expect(settings.auditLogRetentionDays).toBe(730);
    expect(settings.legacyUnapplied).toBe(false);
    expect(prisma.system_settings.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ settingValue: "730" }),
      }),
    );
  });

  it.each([
    ["below the minimum", JSON.stringify({ auditLogRetentionDays: 7 })],
    ["above the maximum", JSON.stringify({ auditLogRetentionDays: 99999 })],
    ["not an integer", JSON.stringify({ auditLogRetentionDays: 90.5 })],
    ["a string", JSON.stringify({ auditLogRetentionDays: "90" })],
    ["missing", JSON.stringify({})],
    ["not JSON", "{broken"],
  ])(
    "stores nothing and flags the legacy file when its value is %s",
    async (_label, content) => {
      vi.mocked(prisma.system_settings.findUnique).mockResolvedValue(null);
      vi.mocked(readFile).mockResolvedValue(content);

      const settings = await getGDPRSettings();

      expect(settings.legacyUnapplied).toBe(true);
      expect(prisma.system_settings.upsert).not.toHaveBeenCalled();
    },
  );

  it("flags an unreadable legacy file", async () => {
    vi.mocked(prisma.system_settings.findUnique).mockResolvedValue(null);
    vi.mocked(readFile).mockRejectedValue(
      Object.assign(new Error("denied"), { code: "EACCES" }),
    );

    expect((await getGDPRSettings()).legacyUnapplied).toBe(true);
    expect(prisma.system_settings.upsert).not.toHaveBeenCalled();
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
