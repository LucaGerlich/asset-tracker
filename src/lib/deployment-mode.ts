import { isLegacyBillingActive } from "@/lib/legacy-billing";

/**
 * Deployment mode detection.
 *
 * There is exactly one switch: cloud mode, on while CONTROL_PLANE_SECRET is
 * set. Without it the deployment follows the self-hosted policy
 * (src/lib/self-hosted-policy.ts); stored entitlements, locks and suspensions
 * are ignored.
 *
 * Use isCloudMode() for hosting decisions: the internal API, the billing
 * handoff, the deployment marker, events to the control plane, storage
 * endpoint rules. Anything that means "active / every feature / no limits"
 * reads the self-hosted policy instead.
 *
 * SELF_HOSTED is deprecated and no longer read.
 */
export function isCloudMode(): boolean {
  return Boolean(process.env.CONTROL_PLANE_SECRET);
}

/**
 * True when the app should offer billing at all: cloud mode with either the
 * control plane's BILLING_URL or the legacy in-core Stripe path configured.
 */
export function isBillingEnabled(): boolean {
  return (
    isCloudMode() &&
    (Boolean(process.env.BILLING_URL) || isLegacyBillingActive())
  );
}
