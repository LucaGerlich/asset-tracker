import prisma from "./prisma";
import { logger } from "./logger";
import { getGDPRSettings } from "./gdpr-settings";

/**
 * Purge audit logs older than the configured retention period.
 * Returns the number of deleted records (0 when the purge is paused).
 */
export async function purgeExpiredAuditLogs(): Promise<number> {
  const settings = await getGDPRSettings();
  if (settings.legacyUnapplied) {
    logger.warn(
      "Audit log purge skipped: data/gdpr-settings.json holds a retention value that cannot be applied (30 to 3650 days). Set the retention period on the GDPR page to resume.",
    );
    return 0;
  }
  const cutoffDate = new Date();
  cutoffDate.setDate(cutoffDate.getDate() - settings.auditLogRetentionDays);

  const result = await prisma.audit_logs.deleteMany({
    where: {
      createdAt: { lt: cutoffDate },
    },
  });

  return result.count;
}
