import prisma from "./prisma";
import crypto from "crypto";
import { decrypt } from "./encryption";
import { validateOutboundUrl } from "./url-validation";
import { logger } from "./logger";

/**
 * Available webhook events
 */
export const WEBHOOK_EVENTS = {
  "asset.created": "Asset created",
  "asset.updated": "Asset updated",
  "asset.deleted": "Asset deleted",
  "asset.assigned": "Asset assigned to user",
  "asset.unassigned": "Asset unassigned from user",
  "asset.checked_out": "Asset checked out",
  "asset.checked_in": "Asset checked in",
  "asset.reserved": "Asset reservation created",
  "asset.reservation_approved": "Asset reservation approved",
  "user.created": "User created",
  "user.updated": "User updated",
  "license.assigned": "License assigned",
  "license.expiring": "License expiring soon",
  "consumable.low_stock": "Consumable stock low",
  "consumable.critical_stock": "Consumable stock critical",
  "maintenance.due": "Maintenance due",
  "import.completed": "Bulk import completed",
  "import.failed": "Bulk import failed",
  "component.created": "Component created",
  "component.updated": "Component updated",
  "component.deleted": "Component deleted",
  "component.checked_out": "Component checked out to asset",
  "component.checked_in": "Component checked in from asset",
  "component.low_stock": "Component stock low",
  "license.seat_assigned": "License seat assigned",
  "license.seat_unassigned": "License seat unassigned",
  "kit.checked_out": "Kit checked out",
  "audit.campaign_created": "Audit campaign created",
  "audit.campaign_completed": "Audit campaign completed",
  "audit.asset_scanned": "Asset scanned in audit",
  "asset.bulk_checked_out": "Assets bulk checked out",
  "ldap.sync_completed": "LDAP user sync completed",
  "intune.sync_completed": "Intune device sync completed",
  "user.sso_login": "User logged in via SSO",
} as const;

/** No longer offered or sent; stored subscriptions to these stay valid. */
export const RETIRED_WEBHOOK_EVENTS: readonly string[] = ["eula.accepted"];

export type WebhookEvent = keyof typeof WEBHOOK_EVENTS;

/** Sent by an automation rule to the one webhook it names; not subscribable. */
export const AUTOMATION_EVENT = "automation.triggered";

interface WebhookPayload {
  event: WebhookEvent | typeof AUTOMATION_EVENT;
  timestamp: string;
  data: Record<string, unknown>;
  organizationId?: string | null;
}

/**
 * Generate HMAC signature for webhook payload
 */
function generateSignature(payload: string, secret: string): string {
  return crypto.createHmac("sha256", secret).update(payload).digest("hex");
}

/**
 * Trigger webhooks for a specific event.
 *
 * With an organization the event reaches that organization's webhooks plus the
 * global ones (organizationId null). Without one it reaches the global webhooks
 * only; it must never fall through to every organization's webhooks.
 */
export async function triggerWebhook(
  event: WebhookEvent,
  data: Record<string, unknown>,
  organizationId?: string | null,
): Promise<void> {
  try {
    // Find active webhooks subscribed to this event
    const webhooks = await prisma.webhook.findMany({
      where: {
        isActive: true,
        events: {
          has: event,
        },
        ...(organizationId
          ? { OR: [{ organizationId }, { organizationId: null }] }
          : { organizationId: null }),
      },
    });

    if (webhooks.length === 0) {
      return;
    }

    const payload: WebhookPayload = {
      event,
      timestamp: new Date().toISOString(),
      data,
      organizationId,
    };

    // Trigger webhooks in parallel
    const deliveries = webhooks.map((webhook) =>
      deliverWebhook(webhook, payload),
    );

    await Promise.allSettled(deliveries);
  } catch (error) {
    logger.error("Error triggering webhooks", { error });
  }
}

/**
 * Post an automation rule's event to the webhook it names, signed, checked and
 * logged like every delivery. Returns whether the first attempt succeeded.
 */
export async function sendToWebhook(
  webhook: Parameters<typeof deliverWebhook>[0],
  data: Record<string, unknown>,
  organizationId: string,
): Promise<boolean> {
  return deliverWebhook(webhook, {
    event: AUTOMATION_EVENT,
    timestamp: new Date().toISOString(),
    data,
    organizationId,
  });
}

/**
 * Deliver webhook payload to a specific endpoint. Failed attempts are retried
 * later; the result is that of this attempt.
 */
async function deliverWebhook(
  webhook: {
    id: string;
    url: string;
    secret: string | null;
    retryAttempts: number;
  },
  payload: WebhookPayload,
  attempt = 1,
): Promise<boolean> {
  const payloadString = JSON.stringify(payload);
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-Webhook-Event": payload.event,
    "X-Webhook-Timestamp": payload.timestamp,
    "X-Webhook-Delivery-Id": crypto.randomUUID(),
  };

  if (webhook.secret) {
    // Decrypt the stored secret before using it for HMAC signing
    const plaintextSecret = decrypt(webhook.secret);
    headers["X-Webhook-Signature"] = generateSignature(
      payloadString,
      plaintextSecret,
    );
  }

  // SSRF protection: validate URL before making outbound request
  const urlCheck = await validateOutboundUrl(webhook.url);
  if (!urlCheck.valid) {
    logger.warn("Webhook delivery blocked by SSRF protection", {
      webhookId: webhook.id,
      url: webhook.url,
      reason: urlCheck.error,
    });
    await prisma.webhookDelivery.create({
      data: {
        webhookId: webhook.id,
        event: payload.event,
        payload: payload as object,
        statusCode: 0,
        response: `Blocked: ${urlCheck.error}`,
        attempt,
        success: false,
      },
    });
    return false;
  }

  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 30000); // 30 second timeout

    const response = await fetch(webhook.url, {
      method: "POST",
      headers,
      body: payloadString,
      signal: controller.signal,
      // Never follow redirects: the target was validated, a redirect target was not
      redirect: "manual",
    });

    clearTimeout(timeoutId);

    if (response.status >= 300 && response.status < 400) {
      await prisma.webhookDelivery.create({
        data: {
          webhookId: webhook.id,
          event: payload.event,
          payload: payload as object,
          statusCode: response.status,
          response: "Blocked: redirects are not followed",
          attempt,
          success: false,
        },
      });
      return false;
    }

    const responseText = await response.text().catch(() => "");

    await prisma.webhookDelivery.create({
      data: {
        webhookId: webhook.id,
        event: payload.event,
        payload: payload as object,
        statusCode: response.status,
        response: responseText.slice(0, 1000), // Limit response size
        attempt,
        success: response.ok,
      },
    });

    // Retry on failure (5xx errors or network issues)
    if (
      !response.ok &&
      response.status >= 500 &&
      attempt < webhook.retryAttempts
    ) {
      const delay = Math.pow(2, attempt) * 1000; // Exponential backoff
      setTimeout(() => deliverWebhook(webhook, payload, attempt + 1), delay);
    }
    return response.ok;
  } catch (error) {
    const errorMessage =
      error instanceof Error ? error.message : "Unknown error";

    await prisma.webhookDelivery.create({
      data: {
        webhookId: webhook.id,
        event: payload.event,
        payload: payload as object,
        attempt,
        success: false,
        error: errorMessage,
      },
    });

    if (attempt < webhook.retryAttempts) {
      const delay = Math.pow(2, attempt) * 1000; // Exponential backoff
      setTimeout(() => deliverWebhook(webhook, payload, attempt + 1), delay);
    }
    return false;
  }
}

/**
 * Verify webhook signature (for incoming webhooks from external systems)
 */
export function verifyWebhookSignature(
  payload: string,
  signature: string,
  secret: string,
): boolean {
  const expectedSignature = generateSignature(payload, secret);

  // Use timing-safe comparison to prevent timing attacks
  if (signature.length !== expectedSignature.length) {
    return false;
  }

  return crypto.timingSafeEqual(
    Buffer.from(signature),
    Buffer.from(expectedSignature),
  );
}

/**
 * Get list of all available webhook events
 */
export function getWebhookEvents(): {
  event: WebhookEvent;
  description: string;
}[] {
  return Object.entries(WEBHOOK_EVENTS).map(([event, description]) => ({
    event: event as WebhookEvent,
    description,
  }));
}
