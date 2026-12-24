/**
 * Scheduled Reports Processing
 *
 * Processes due report schedules: queues an email that links to the
 * reports page in the app (mail clients block data: URIs, and the page is
 * login-gated so no report data leaves the app), and updates the next run time.
 */

import prisma from "@/lib/prisma";
import { queueEmail } from "@/lib/email";
import {
  renderTemplate,
  renderTextTemplate,
  emailTemplates,
} from "@/lib/email/templates";
import { logger } from "@/lib/logger";
import { getBaseUrl } from "@/lib/url";
import { mayUseAccount } from "@/lib/user-status";

interface ProcessResult {
  processed: number;
  succeeded: number;
  failed: number;
}

export async function processScheduledReports(): Promise<ProcessResult> {
  const now = new Date();

  const dueSchedules = await prisma.reportSchedule.findMany({
    where: {
      isActive: true,
      nextRunAt: { lte: now },
    },
    include: {
      user: {
        select: {
          userid: true,
          firstname: true,
          lastname: true,
          email: true,
          isActive: true,
          accessExpiresAt: true,
          organizationId: true,
        },
      },
    },
  });

  let processed = 0;
  let succeeded = 0;
  let failed = 0;

  for (const schedule of dueSchedules) {
    processed++;

    // Skip if the account may not be used or has no email
    if (!mayUseAccount(schedule.user) || !schedule.user.email) {
      await updateNextRun(schedule.id, schedule.frequency, now);
      continue;
    }

    // The schedule was created for the user's organization at that time. If the
    // user moved on, the report would leak the old tenant's data to them.
    if (schedule.organizationId !== schedule.user.organizationId) {
      logger.warn("Deactivating scheduled report: user left its organization", {
        scheduleId: schedule.id,
      });
      await prisma.reportSchedule.update({
        where: { id: schedule.id },
        data: { isActive: false },
      });
      continue;
    }

    try {
      const reportTypeLabel =
        schedule.reportType.charAt(0).toUpperCase() +
        schedule.reportType.slice(1);

      const html = renderTemplate(emailTemplates.scheduledReport.html, {
        userName: `${schedule.user.firstname} ${schedule.user.lastname}`,
        reportType: reportTypeLabel,
        format: schedule.format.toUpperCase(),
        generatedAt: now.toLocaleString(),
      });

      const subject = renderTextTemplate(
        emailTemplates.scheduledReport.subject,
        {
          reportType: reportTypeLabel,
        },
      );

      const reportsUrl = `${getBaseUrl()}/reports`;
      const linkHtml = `${html}<p style="margin-top: 20px;"><a href="${reportsUrl}" style="background: #2563eb; color: white; padding: 10px 20px; text-decoration: none; border-radius: 6px;">Open ${reportTypeLabel} report</a></p>`;

      await queueEmail(
        schedule.user.userid,
        "scheduled_report",
        schedule.user.email,
        subject,
        linkHtml,
      );

      await prisma.reportSchedule.update({
        where: { id: schedule.id },
        data: {
          lastSentAt: now,
          nextRunAt: computeNextRunAt(schedule.frequency, now),
        },
      });

      succeeded++;
    } catch (error) {
      logger.error("Failed to process scheduled report", {
        scheduleId: schedule.id,
        reportType: schedule.reportType,
        error,
      });
      // Still advance nextRunAt to avoid retrying the same failure forever
      await updateNextRun(schedule.id, schedule.frequency, now);
      failed++;
    }
  }

  if (processed > 0) {
    logger.info("Scheduled reports processing complete", {
      processed,
      succeeded,
      failed,
    });
  }

  return { processed, succeeded, failed };
}

async function updateNextRun(
  scheduleId: string,
  frequency: string,
  fromDate: Date,
): Promise<void> {
  await prisma.reportSchedule.update({
    where: { id: scheduleId },
    data: { nextRunAt: computeNextRunAt(frequency, fromDate) },
  });
}

export function computeNextRunAt(frequency: string, fromDate: Date): Date {
  const next = new Date(fromDate);
  switch (frequency) {
    case "daily":
      next.setDate(next.getDate() + 1);
      break;
    case "weekly":
      next.setDate(next.getDate() + 7);
      break;
    case "monthly":
      next.setMonth(next.getMonth() + 1);
      break;
    default:
      next.setDate(next.getDate() + 7); // fallback to weekly
  }
  return next;
}
