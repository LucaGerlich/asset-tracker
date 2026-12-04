import { headers } from "next/headers";
import { auth } from "@/lib/auth";

/**
 * Id (`sessions.id`) of the session that carries the current request, or null
 * for requests without a browser session such as API-key calls. The session
 * model has no field mapping for `id`, so BetterAuth's session id is the
 * table's primary key.
 */
export async function getCurrentSessionId(): Promise<string | null> {
  const session = await auth.api.getSession({ headers: await headers() });
  return session?.session?.id ?? null;
}
