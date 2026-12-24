import { validateServiceUrl } from "@/lib/control-plane/config";
import type { EnvRecord } from "@/lib/env-record";

/**
 * DYMO Connect listens on the computer of the person printing: its SDK tries
 * these ports on both names. A policy cannot name a port range.
 */
const DYMO_CONNECT_ORIGINS = ["127.0.0.1", "localhost"].flatMap((host) =>
  Array.from({ length: 10 }, (_, i) => `https://${host}:${41951 + i}`),
);

/** The origin Stripe's billing portal answers form posts from (legacy billing). */
const STRIPE_BILLING_ORIGIN = "https://billing.stripe.com";

/**
 * The origin of BILLING_URL, or null when it is unset or invalid. It applies
 * the same rules as startup validation (https, no credentials, no query, no
 * path), so a value the server refused to start with never reaches a header.
 * Never throws: the proxy calls this on every request.
 */
export function getBillingOrigin(env: EnvRecord = process.env): string | null {
  const value = env.BILLING_URL;
  if (!value) return null;
  const problem = validateServiceUrl("BILLING_URL", value, env, {
    originOnly: true,
  });
  return problem === null ? new URL(value).origin : null;
}

/** The Content-Security-Policy header value for one request. */
export function buildCspHeader(
  nonce: string,
  env: EnvRecord = process.env,
): string {
  const billingOrigin = getBillingOrigin(env);
  const formAction = [
    "'self'",
    // Stripe: the /suspended "Manage subscription" form POST is answered with a
    // 303 to the billing portal, and Chrome applies form-action to that redirect.
    STRIPE_BILLING_ORIGIN,
    // The control plane receives the handoff form (POST /api/billing/handoff).
    ...(billingOrigin ? [billingOrigin] : []),
  ].join(" ");

  const directives = [
    "default-src 'self'",
    `script-src 'nonce-${nonce}' 'strict-dynamic' 'unsafe-inline' 'unsafe-eval'`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    `connect-src 'self' https://*.sentry.io https://*.stripe.com https://*.basemaps.cartocdn.com https://*.cartocdn.com https://nominatim.openstreetmap.org https://challenges.cloudflare.com ${DYMO_CONNECT_ORIGINS.join(" ")}`,
    "worker-src 'self' blob:",
    "frame-src 'self' https://*.stripe.com https://challenges.cloudflare.com",
    "object-src 'none'",
    "base-uri 'self'",
    `form-action ${formAction}`,
    "frame-ancestors 'none'",
  ];
  return directives.join("; ");
}
