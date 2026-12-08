import { createHmac, randomUUID } from "node:crypto";
import { after } from "next/server";
import { isCloudMode } from "@/lib/deployment-mode";
import { logger } from "@/lib/logger";
import { getBillingContacts, type BillingContact } from "./billing-contact";
import { deriveKey } from "./keys";

/**
 * Events from the core to the control plane (SaaS boundary spec, 4.4). The only
 * event is `org.created`. Delivery is best effort: the control plane's nightly
 * reconcile (`GET /api/internal/orgs?createdAfter=`) recovers anything missed,
 * so a failure is logged and never reaches the user.
 */

export interface OrgCreatedPayload {
  id: string;
  name: string;
  slug: string;
  createdAt: string;
  billingContact: BillingContact | null;
}

const MAX_ATTEMPTS = 3;
const ATTEMPT_TIMEOUT_MS = 5_000;
/** Pause before attempt 2 and before attempt 3. */
const BACKOFF_MS: readonly number[] = [500, 1_000];

/** `sha256=` + hex HMAC-SHA256 over `<timestamp>.<rawBody>`. */
export function signEvent(
  rawBody: string,
  timestamp: string,
  key: Uint8Array,
): string {
  const digest = createHmac("sha256", key)
    .update(`${timestamp}.${rawBody}`)
    .digest("hex");
  return `sha256=${digest}`;
}

export interface DeliverEventOptions {
  /** Test seam: defaults to the global `fetch`. */
  fetchImpl?: typeof fetch;
  /** Test seam: defaults to a timer. */
  sleep?: (ms: number) => Promise<void>;
  /** Added to every log line, for example `{ orgId }`. */
  logContext?: Readonly<Record<string, string>>;
}

// A string discriminant: the repository compiles without strictNullChecks,
// where a boolean discriminant does not narrow.
type AttemptOutcome =
  | { kind: "delivered" }
  | { kind: "failed"; retry: boolean; status: number | null; error?: unknown };

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Network errors and timeouts are retried, and so are 408, 429 and 5xx. */
function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

async function discardBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    // The body is not needed; a failed cancel changes nothing.
  }
}

async function attemptOnce(
  fetchImpl: typeof fetch,
  url: string,
  rawBody: string,
  headers: Record<string, string>,
): Promise<AttemptOutcome> {
  try {
    const response = await fetchImpl(url, {
      method: "POST",
      headers,
      body: rawBody,
      // A redirect is never followed: the receiver is configured, not
      // discovered, and a 3xx would resend the signed body elsewhere.
      redirect: "manual",
      signal: AbortSignal.timeout(ATTEMPT_TIMEOUT_MS),
    });
    await discardBody(response);
    if (response.ok) return { kind: "delivered" };
    return {
      kind: "failed",
      retry: isRetryableStatus(response.status),
      status: response.status,
    };
  } catch (error) {
    return { kind: "failed", retry: true, status: null, error };
  }
}

/**
 * POSTs one signed event. Up to 3 attempts with a 5 s timeout each and a pause
 * of 500 ms then 1000 ms between them. `rawBody` is sent byte for byte, and the
 * event id and the timestamp are fixed across attempts, so the receiver can
 * deduplicate a retry. Resolves `true` when a 2xx arrived, `false` otherwise;
 * it never rejects.
 */
export async function deliverEvent(
  url: string,
  rawBody: string,
  options: DeliverEventOptions = {},
): Promise<boolean> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const sleep = options.sleep ?? defaultSleep;
  const context = options.logContext ?? {};

  let target: string;
  let headers: Record<string, string>;
  try {
    // Logged instead of the full URL: the path of an operator-set URL may
    // carry a secret.
    target = new URL(url).origin;
    const timestamp = String(Math.floor(Date.now() / 1000));
    headers = {
      "content-type": "application/json",
      "x-event-id": randomUUID(),
      "x-timestamp": timestamp,
      "x-signature": signEvent(rawBody, timestamp, deriveKey("events-v1")),
    };
  } catch (error) {
    logger.error("Control plane event could not be prepared", {
      ...context,
      error,
    });
    return false;
  }

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const outcome = await attemptOnce(fetchImpl, url, rawBody, headers);
    if (outcome.kind === "delivered") return true;

    const willRetry = outcome.retry && attempt < MAX_ATTEMPTS;
    const details = {
      ...context,
      eventId: headers["x-event-id"],
      attempt,
      target,
      status: outcome.status,
      error: outcome.error,
    };
    if (willRetry) {
      logger.warn("Control plane event delivery failed, retrying", details);
    } else {
      logger.error("Control plane event delivery failed", details);
      return false;
    }
    await sleep(BACKOFF_MS[attempt - 1]);
  }
  return false;
}

interface OrgCreatedSource {
  id: string;
  name: string;
  slug: string;
  createdAt: Date;
}

async function lookupBillingContact(
  orgId: string,
): Promise<BillingContact | null> {
  try {
    return (await getBillingContacts([orgId])).get(orgId) ?? null;
  } catch (error) {
    logger.warn(
      "Billing contact lookup failed; sending org.created without it",
      {
        orgId,
        error,
      },
    );
    return null;
  }
}

/** Runs inside `after()` (or detached); never rejects. */
async function sendOrgCreated(
  org: OrgCreatedSource,
  url: string,
): Promise<void> {
  try {
    // Read here, after the creating transaction has committed: the admin does
    // not exist yet when the organization row is written.
    const payload: OrgCreatedPayload = {
      id: org.id,
      name: org.name,
      slug: org.slug,
      createdAt: org.createdAt.toISOString(),
      billingContact: await lookupBillingContact(org.id),
    };
    const delivered = await deliverEvent(url, JSON.stringify(payload), {
      logContext: { orgId: org.id, event: "org.created" },
    });
    if (!delivered) {
      logger.error("org.created was not delivered; reconcile will pick it up", {
        orgId: org.id,
      });
    }
  } catch (error) {
    logger.error("org.created event failed", { orgId: org.id, error });
  }
}

/**
 * Announces a new organization to the control plane. Call it after the
 * transaction that created the organization has resolved. Does nothing outside
 * cloud mode or without CONTROL_PLANE_WEBHOOK_URL. Delivery runs in `after()`
 * so the response is not held up; outside a request scope (scripts, tests)
 * `after` throws and the delivery runs detached instead. Never throws.
 */
export function notifyOrgCreated(org: OrgCreatedSource): void {
  try {
    if (!isCloudMode()) return;
    const url = process.env.CONTROL_PLANE_WEBHOOK_URL;
    if (!url) return;

    const task = (): Promise<void> => sendOrgCreated(org, url);
    try {
      after(task);
    } catch {
      void task();
    }
  } catch (error) {
    logger.error("Could not schedule the org.created event", { error });
  }
}
