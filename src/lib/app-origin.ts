import { getBaseUrl } from "@/lib/url";

/**
 * The application's origin: scheme, host and port, with no path and no
 * trailing slash. BETTER_AUTH_URL may carry either, so every origin
 * comparison (the handoff Origin check) and every token issuer must use this
 * instead of the raw value.
 */
export function getAppOrigin(): string {
  return new URL(getBaseUrl()).origin;
}
