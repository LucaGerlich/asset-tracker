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

/** How long records of the platform are kept that can name people. */
const PLATFORM_RECORD_DAYS = 90;

/**
 * Deletes old records that belong to no organization. A removal of personal data
 * stays inside its organization and does not reach them.
 */
export async function purgePlatformRecords(): Promise<number> {
  const before = new Date();
  before.setDate(before.getDate() - PLATFORM_RECORD_DAYS);

  const results = await prisma.$transaction([
    prisma.notification_queue.deleteMany({
      where: { userId: null, organizationId: null, createdAt: { lt: before } },
    }),
    prisma.ldapSyncLog.deleteMany({
      where: { organizationId: null, createdAt: { lt: before } },
    }),
    prisma.webhookDelivery.deleteMany({
      where: {
        webhook: { organizationId: null },
        deliveredAt: { lt: before },
      },
    }),
  ]);
  return results.reduce((sum, { count }) => sum + count, 0);
}
