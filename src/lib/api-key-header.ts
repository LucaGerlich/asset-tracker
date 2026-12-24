/**
 * The API key a request carries (`Authorization: Bearer at_...`), or null.
 * A request that carries one is authenticated by it alone: every lookup of the
 * acting user must ask this before it looks at the session cookie, otherwise
 * permissions and data scope can come from two different users.
 */
export function apiKeyFromHeaders(headers: Headers): string | null {
  const match = headers.get("authorization")?.match(/^Bearer\s+(at_.+)$/i);
  return match ? match[1] : null;
}
