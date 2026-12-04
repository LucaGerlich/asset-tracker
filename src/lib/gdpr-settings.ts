import prisma from "./prisma";

export const AUDIT_LOG_RETENTION_KEY = "gdpr.audit_log_retention_days";
export const MIN_AUDIT_LOG_RETENTION_DAYS = 30;
export const MAX_AUDIT_LOG_RETENTION_DAYS = 3650;
export const DEFAULT_AUDIT_LOG_RETENTION_DAYS = 365;

export interface GDPRSettings {
  auditLogRetentionDays: number;
  updatedAt: string | null;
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
 * retention cron for every organization). A missing or corrupt row falls back
 * to the default so the cron never deletes with a nonsensical cutoff.
 */
export async function getGDPRSettings(): Promise<GDPRSettings> {
  const row = await prisma.system_settings.findUnique({
    where: { settingKey: AUDIT_LOG_RETENTION_KEY },
  });
  const parsed = Number(row?.settingValue);
  return {
    auditLogRetentionDays: isValidRetention(parsed)
      ? parsed
      : DEFAULT_AUDIT_LOG_RETENTION_DAYS,
    updatedAt: row ? row.updatedAt.toISOString() : null,
  };
}

export async function saveAuditLogRetentionDays(
  days: number,
): Promise<GDPRSettings> {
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
