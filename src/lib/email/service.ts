import type { Prisma } from "@prisma/client";
import prisma from "../prisma";
import { createEmailProvider } from "./providers";
import type { EmailOptions, EmailProvider, EmailSendResult } from "./types";
import { decrypt } from "../encryption";
import { logger } from "@/lib/logger";

interface EmailConfig {
  provider: EmailProvider;
  apiKey: string;
  fromEmail: string;
  fromName: string;
  domain?: string;
  region?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
}

/**
 * Get email configuration from database or environment
 */
async function getEmailConfig(): Promise<EmailConfig | null> {
  try {
    // Try to get configuration from database first
    const settings = await prisma.system_settings.findMany({
      where: { category: "email" },
    });

    // Decrypt encrypted settings (API keys, secrets) on the fly
    const configMap = new Map(
      settings.map((s) => [
        s.settingKey,
        s.isEncrypted && s.settingValue
          ? decrypt(s.settingValue)
          : s.settingValue,
      ]),
    );

    const provider = configMap.get("email_provider") as
      EmailProvider | undefined;
    const apiKey = configMap.get("email_api_key");
    const fromEmail = configMap.get("email_from");
    const fromName = configMap.get("email_from_name");

    if (provider && apiKey && fromEmail) {
      return {
        provider,
        apiKey: apiKey as string,
        fromEmail: fromEmail as string,
        fromName: (fromName as string) || "Asset Tracker",
        domain:
          (configMap.get("email_domain") as string | undefined) || undefined,
        region:
          (configMap.get("email_region") as string | undefined) || undefined,
        accessKeyId:
          (configMap.get("email_access_key_id") as string | undefined) ||
          undefined,
        secretAccessKey:
          (configMap.get("email_secret_access_key") as string | undefined) ||
          undefined,
      };
    }

    // Fall back to environment variables
    const envProvider = process.env.EMAIL_PROVIDER as EmailProvider | undefined;
    const envFromEmail = process.env.EMAIL_FROM;

    if (envProvider && envFromEmail) {
      return {
        provider: envProvider,
        apiKey: getProviderApiKey(envProvider),
        fromEmail: envFromEmail,
        fromName: process.env.EMAIL_FROM_NAME || "Asset Tracker",
        domain: process.env.MAILGUN_DOMAIN,
        region: process.env.AWS_REGION,
        accessKeyId: process.env.AWS_ACCESS_KEY_ID,
        secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
      };
    }

    return null;
  } catch (error) {
    logger.error("Failed to get email config", { error });
    return null;
  }
}

function getProviderApiKey(provider: EmailProvider): string {
  switch (provider) {
    case "brevo":
      return process.env.BREVO_API_KEY || "";
    case "sendgrid":
      return process.env.SENDGRID_API_KEY || "";
    case "mailgun":
      return process.env.MAILGUN_API_KEY || "";
    case "postmark":
      return process.env.POSTMARK_API_KEY || "";
    case "ses":
      return ""; // SES uses access keys instead
    default:
      return "";
  }
}

/**
 * Send an email using the configured provider
 */
export async function sendEmail(
  options: EmailOptions,
): Promise<EmailSendResult> {
  const config = await getEmailConfig();

  if (!config) {
    return {
      success: false,
      error:
        "Email is not configured. Please configure an email provider in Admin Settings.",
    };
  }

  try {
    const provider = createEmailProvider(config.provider, {
      apiKey: config.apiKey,
      fromEmail: config.fromEmail,
      fromName: config.fromName,
      domain: config.domain,
      region: config.region,
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    });

    return await provider.send(options);
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "Failed to send email",
    };
  }
}

/**
 * Test email configuration
 */
export async function testEmailConnection(): Promise<{
  success: boolean;
  error?: string;
}> {
  const config = await getEmailConfig();

  if (!config) {
    return {
      success: false,
      error: "Email is not configured",
    };
  }

  try {
    const provider = createEmailProvider(config.provider, {
      apiKey: config.apiKey,
      fromEmail: config.fromEmail,
      fromName: config.fromName,
      domain: config.domain,
      region: config.region,
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    });

    const connected = await provider.testConnection();
    return {
      success: connected,
      error: connected ? undefined : "Connection test failed",
    };
  } catch (error) {
    return {
      success: false,
      error:
        error instanceof Error ? error.message : "Failed to test connection",
    };
  }
}

/**
 * Queue an email for sending. Returns the id of the queued row so the caller
 * can send exactly that mail right away (see processEmailQueue `ids`).
 */
export async function queueEmail(
  userId: string | null,
  type: string,
  recipient: string,
  subject: string,
  body: string,
  /** The sender of a mail to an address without an account. */
  organizationId: string | null = null,
  /** A transaction the mail is queued in. */
  db: Prisma.TransactionClient = prisma,
): Promise<string> {
  const row = await db.notification_queue.create({
    select: { id: true },
    data: {
      userId,
      organizationId,
      type,
      recipient,
      subject,
      body,
      status: "pending",
      scheduledAt: new Date(),
    },
  });
  return row.id;
}

const DEFAULT_QUEUE_BATCH_SIZE = 25;
// Fallback when the caller passes no deadline. Stays well below the 60s
// maxDuration of the notifications cron route.
const DEFAULT_QUEUE_TIME_BUDGET_MS = 45_000;

interface ProcessEmailQueueOptions {
  batchSize?: number;
  /** Only process these queued rows (e.g. the ones an event just created). */
  ids?: string[];
  /**
   * Epoch milliseconds: only rows queued since then. A cron run passes its
   * start time to send its own mails, so the deadline is measured from it.
   */
  queuedSince?: number;
  /**
   * Epoch milliseconds after which no further email is started. Callers that
   * run under a hard function timeout derive it from when the function
   * started, so earlier work in the same run counts against the budget.
   */
  deadline?: number;
}

const STALE_CLAIM_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 3;

/**
 * Put rows whose run died after claiming them (still "sending" long past any
 * normal send) back in the queue. The interrupted attempt counts, so a mail
 * that keeps killing its run ends up "failed" instead of looping.
 */
async function releaseStaleClaims(): Promise<void> {
  const stale = {
    status: "sending",
    claimedAt: { lt: new Date(Date.now() - STALE_CLAIM_MS) },
  };
  await prisma.notification_queue.updateMany({
    where: { ...stale, attempts: { gte: MAX_ATTEMPTS - 1 } },
    data: { status: "failed", attempts: { increment: 1 } },
  });
  await prisma.notification_queue.updateMany({
    where: { ...stale, attempts: { lt: MAX_ATTEMPTS - 1 } },
    data: { status: "pending", attempts: { increment: 1 } },
  });
}

/**
 * Process pending emails in the queue. Every row is claimed with a conditional
 * pending -> sending update before it is sent, so two runs at the same time
 * never send the same mail. Drains the queue in batches until it is
 * empty or the deadline passes; the deadline is checked before EACH email so a
 * run is never killed between the provider accepting a mail and the row being
 * marked sent (which would send it twice on the next run). An email is
 * attempted at most once per run so a failing one cannot burn its remaining
 * attempts back to back.
 */
export async function processEmailQueue(
  options: ProcessEmailQueueOptions = {},
): Promise<{
  processed: number;
  succeeded: number;
  failed: number;
}> {
  const batchSize = options.batchSize ?? DEFAULT_QUEUE_BATCH_SIZE;
  const { queuedSince } = options;
  const deadline =
    options.deadline ??
    (queuedSince ?? Date.now()) + DEFAULT_QUEUE_TIME_BUDGET_MS;
  const attemptedIds: string[] = [];

  if (options.ids && options.ids.length === 0) {
    return { processed: 0, succeeded: 0, failed: 0 };
  }

  await releaseStaleClaims();

  let processed = 0;
  let succeeded = 0;
  let failed = 0;
  let outOfTime = false;

  while (!outOfTime) {
    const pendingEmails = await prisma.notification_queue.findMany({
      where: {
        status: "pending",
        scheduledAt: { lte: new Date() },
        attempts: { lt: 3 }, // Max 3 attempts
        ...(queuedSince ? { createdAt: { gte: new Date(queuedSince) } } : {}),
        ...(options.ids || attemptedIds.length > 0
          ? {
              id: {
                ...(options.ids ? { in: options.ids } : {}),
                ...(attemptedIds.length > 0 ? { notIn: attemptedIds } : {}),
              },
            }
          : {}),
      },
      take: batchSize,
      orderBy: { scheduledAt: "asc" },
    });

    for (const email of pendingEmails) {
      if (Date.now() >= deadline) {
        outOfTime = true;
        break;
      }
      attemptedIds.push(email.id);
      // Claim the row; another processor that got there first wins.
      const claim = await prisma.notification_queue.updateMany({
        where: { id: email.id, status: "pending" },
        data: { status: "sending", claimedAt: new Date() },
      });
      if (claim.count === 0) continue;
      processed++;
      if (await deliverQueuedEmail(email)) {
        succeeded++;
      } else {
        failed++;
      }
    }

    if (pendingEmails.length < batchSize) break;
  }

  return {
    processed,
    succeeded,
    failed,
  };
}

/** Send one queued email and record the outcome. Returns true on success. */
async function deliverQueuedEmail(email: {
  id: string;
  recipient: string;
  subject: string;
  body: string;
  type: string;
  attempts: number;
}): Promise<boolean> {
  const result = await sendEmail({
    to: email.recipient,
    subject: email.subject,
    html: email.body,
  });

  if (result.success) {
    await prisma.notification_queue.update({
      where: { id: email.id },
      data: {
        status: "sent",
        sentAt: new Date(),
      },
    });
    return true;
  }

  await prisma.notification_queue.update({
    where: { id: email.id },
    data: {
      attempts: email.attempts + 1,
      lastError: result.error,
      status: email.attempts + 1 >= 3 ? "failed" : "pending",
    },
  });
  if (email.attempts + 1 >= 3) {
    logger.error("Email permanently failed after 3 attempts", {
      type: "email_dead_letter",
      emailId: email.id,
      recipient: email.recipient,
      subject: email.subject,
      emailType: email.type,
      lastError: result.error,
    });
  }
  return false;
}

/**
 * Check if email is configured
 */
export async function isEmailConfigured(): Promise<boolean> {
  const config = await getEmailConfig();
  return config !== null;
}
