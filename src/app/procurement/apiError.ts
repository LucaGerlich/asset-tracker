/**
 * The sentence to show for a failed procurement request. Never returns
 * anything but a string, whatever the body contains.
 */
export async function readApiError(
  response: Response,
  fallback: string,
): Promise<string> {
  const data: unknown = await response.json().catch(() => null);
  if (typeof data !== "object" || data === null) return fallback;
  const { error, fields } = data as { error?: unknown; fields?: unknown };
  if (typeof error !== "string" || !error) return fallback;
  if (typeof fields !== "object" || fields === null) return error;
  const first = Object.entries(fields)[0];
  return first ? `${error}: ${first[0]}: ${String(first[1])}` : error;
}
