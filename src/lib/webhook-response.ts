/**
 * Webhook rows as API responses. The stored secret is encrypted, and global
 * webhooks (no organization) are listed to every tenant, so it never leaves the
 * server: callers learn only whether one is set. A new secret is written
 * through PUT, never read back.
 */
export type PublicWebhook<T extends { secret: string | null }> = Omit<
  T,
  "secret"
> & { hasSecret: boolean };

export function toPublicWebhook<T extends { secret: string | null }>(
  webhook: T,
): PublicWebhook<T> {
  const { secret, ...rest } = webhook;
  return { ...rest, hasSecret: Boolean(secret) };
}

/**
 * Where a webhook points to, for the audit log. The path, the query and a
 * user name in the address are how many receivers recognise the sender.
 */
export const webhookTarget = (url: string): string | null =>
  URL.canParse(url) ? new URL(url).origin : null;
