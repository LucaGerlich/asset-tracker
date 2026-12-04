import { readFile } from "fs/promises";
import path from "path";
import prisma from "./prisma";

export const AUDIT_LOG_RETENTION_KEY = "gdpr.audit_log_retention_days";
export const MIN_AUDIT_LOG_RETENTION_DAYS = 30;
export const MAX_AUDIT_LOG_RETENTION_DAYS = 3650;
export const DEFAULT_AUDIT_LOG_RETENTION_DAYS = 365;

export interface GDPRSettings {
  auditLogRetentionDays: number;
  updatedAt: string | null;
  /**
   * True when an earlier installation left a retention value in the legacy
   * settings file that could not be applied. The shown days are then only the
   * default, and the retention job must not purge until an administrator sets
   * a value.
   */
  legacyUnapplied: boolean;
}

type LegacyRetention =
  | { status: "absent" }
  | { status: "valid"; days: number }
  | { status: "unusable" };

/** Where earlier versions kept the retention period (read-only here). */
function legacySettingsFile(): string {
  return path.join(process.cwd(), "data", "gdpr-settings.json");
}

async function readLegacyRetention(): Promise<LegacyRetention> {
  let raw: string;
  try {
    raw = await readFile(legacySettingsFile(), "utf-8");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return { status: "absent" };
    return { status: "unusable" };
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    const days =
      typeof parsed === "object" && parsed !== null
        ? (parsed as { auditLogRetentionDays?: unknown }).auditLogRetentionDays
        : undefined;
    return typeof days === "number" && isValidRetention(days)
      ? { status: "valid", days }
      : { status: "unusable" };
  } catch {
    return { status: "unusable" };
  }
}

function isValidRetention(days: number): boolean {
  return (
    Number.isInteger(days) &&
    days >= MIN_AUDIT_LOG_RETENTION_DAYS &&
    days <= MAX_AUDIT_LOG_RETENTION_DAYS
  );
}

/**
 * The retention period is stored in `system_settings` (global, shared by the
 * retention cron for every organization). A corrupt row falls back to the
 * default so the cron never deletes with a nonsensical cutoff. When the row is
 * missing, a value saved by an earlier version in `data/gdpr-settings.json` is
 * carried over once; if that file exists but holds nothing usable, nothing is
 * guessed and `legacyUnapplied` tells the retention job to skip its purge.
 */
export async function getGDPRSettings(): Promise<GDPRSettings> {
  const row = await prisma.system_settings.findUnique({
    where: { settingKey: AUDIT_LOG_RETENTION_KEY },
  });

  if (!row) {
    const legacy = await readLegacyRetention();
    if (legacy.status === "valid") {
      const saved = await saveAuditLogRetentionDays(legacy.days);
      return { ...saved, legacyUnapplied: false };
    }
    return {
      auditLogRetentionDays: DEFAULT_AUDIT_LOG_RETENTION_DAYS,
      updatedAt: null,
      legacyUnapplied: legacy.status === "unusable",
    };
  }

  const parsed = Number(row.settingValue);
  return {
    auditLogRetentionDays: isValidRetention(parsed)
      ? parsed
      : DEFAULT_AUDIT_LOG_RETENTION_DAYS,
    updatedAt: row.updatedAt.toISOString(),
    legacyUnapplied: false,
  };
}

export async function saveAuditLogRetentionDays(
  days: number,
): Promise<Omit<GDPRSettings, "legacyUnapplied">> {
  if (!isValidRetention(days)) {
    throw new RangeError("Audit log retention is out of range");
  }
  const now = new Date();
  await prisma.system_settings.upsert({
    where: { settingKey: AUDIT_LOG_RETENTION_KEY },
    update: { settingValue: String(days), updatedAt: now },
    create: {
      settingKey: AUDIT_LOG_RETENTION_KEY,
      settingValue: String(days),
      settingType: "number",
      category: "gdpr",
      isEncrypted: false,
      updatedAt: now,
    },
  });
  return { auditLogRetentionDays: days, updatedAt: now.toISOString() };
}
