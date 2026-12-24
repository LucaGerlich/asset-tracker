/**
 * Scheduled Reports Processing
 *
 * Processes due report schedules: queues an email that links to the
 * reports page in the app (mail clients block data: URIs, and the page is
 * login-gated so no report data leaves the app). Each schedule gets its next
 * run time before it is sent.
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
import { utcDay } from "@/lib/calendar-days";

interface ProcessResult {
  processed: number;
  succeeded: number;
  failed: number;
}

export async function processScheduledReports(): Promise<ProcessResult> {
  const now = new Date();

  // Due by calendar day: the job does not fire at the same moment every day.
  const tomorrow = addPeriod(utcDay(now), "daily", 1);
  const dueSchedules = await prisma.reportSchedule.findMany({
    where: {
      isActive: true,
      nextRunAt: { lt: tomorrow },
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
    // Move the schedule on before sending: of two overlapping runs only the
    // one that still finds it due sends the report. A failed send is not
    // retried, so the same failure cannot repeat forever.
    const claimed = await prisma.reportSchedule.updateMany({
      where: { id: schedule.id, isActive: true, nextRunAt: { lt: tomorrow } },
      data: {
        nextRunAt: computeNextRunAt(
          schedule.frequency,
          // The day it started on, so that a short month does not move it.
          schedule.anchorDate ?? schedule.nextRunAt,
          now,
        ),
      },
    });
    if (claimed.count === 0) continue;
    processed++;

    // Skip if the account may not be used or has no email
    if (!mayUseAccount(schedule.user) || !schedule.user.email) continue;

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
        data: { lastSentAt: now },
      });

      succeeded++;
    } catch (error) {
      logger.error("Failed to process scheduled report", {
        scheduleId: schedule.id,
        reportType: schedule.reportType,
        error,
      });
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

/** The UTC day `count` periods after a day; a short month takes its last day. */
function addPeriod(day: Date, frequency: string, count: number): Date {
  const next = new Date(day);
  if (frequency === "monthly") {
    next.setUTCDate(1);
    next.setUTCMonth(next.getUTCMonth() + count);
    const last = new Date(
      Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0),
    ).getUTCDate();
    next.setUTCDate(Math.min(day.getUTCDate(), last));
  } else {
    // Anything that is not daily or monthly runs weekly.
    next.setUTCDate(
      next.getUTCDate() + count * (frequency === "daily" ? 1 : 7),
    );
  }
  return next;
}

/**
 * The first day after today on the schedule that started at `scheduled`, at
 * midnight UTC. Days the job missed are not made up one by one.
 */
export function computeNextRunAt(
  frequency: string,
  scheduled: Date,
  now: Date = scheduled,
): Date {
  const start = utcDay(scheduled);
  const today = utcDay(now);
  let count = 1;
  while (addPeriod(start, frequency, count) <= today) count += 1;
  return addPeriod(start, frequency, count);
}
