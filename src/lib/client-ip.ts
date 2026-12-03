/**
 * The one place that decides which network address a request came from.
 *
 * `X-Forwarded-For` is a list: every proxy appends the address it received the
 * request from, and a client can send entries of its own at the front. Only
 * entries added by proxies we operate or trust can be believed, so the address
 * is taken from the right: with `TRUSTED_PROXY_HOPS` proxies in front of the
 * app, the entry that many places from the end is the client.
 *
 * Application code derives the address from the forwarding chain itself
 * (`getClientIp`), because the request proxy does not run for every path. The
 * `x-client-ip` header the proxy sets exists only as an input for BetterAuth,
 * whose routes under /api/auth/ always pass the proxy; app code never reads it.
 */

export const CLIENT_IP_HEADER = "x-client-ip";

const UNKNOWN_IP = "unknown";
const DEFAULT_TRUSTED_PROXY_HOPS = 1;
const MAX_TRUSTED_PROXY_HOPS = 10;

type HeaderReader = Pick<Headers, "get">;

/** Number of trusted proxies in front of the app (default 1, 0 = none). */
export function getTrustedProxyHops(): number {
  const raw = process.env.TRUSTED_PROXY_HOPS?.trim();
  if (!raw || !/^\d+$/.test(raw)) return DEFAULT_TRUSTED_PROXY_HOPS;
  const hops = Number(raw);
  return hops <= MAX_TRUSTED_PROXY_HOPS ? hops : DEFAULT_TRUSTED_PROXY_HOPS;
}

/**
 * Pick the client address out of `x-forwarded-for`. With 0 hops the header is
 * ignored. A chain shorter than configured yields "unknown": its leftmost
 * entry could have been written by the client itself.
 */
export function resolveClientIp(
  headers: HeaderReader,
  hops: number = getTrustedProxyHops(),
): string {
  if (hops <= 0) return UNKNOWN_IP;
  const entries = (headers.get("x-forwarded-for") ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
  if (entries.length === 0) return UNKNOWN_IP;
  if (entries.length < hops) return UNKNOWN_IP;
  return entries[entries.length - hops] ?? UNKNOWN_IP;
}

/** The client address of this request, derived from `x-forwarded-for`. */
export function getClientIp(headers: HeaderReader): string {
  return resolveClientIp(headers);
}
