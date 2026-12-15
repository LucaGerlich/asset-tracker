import { after } from "next/server";
import { logger } from "@/lib/logger";
import { processEmailQueue } from "./service";

/**
 * Send the queued mails with these ids once the response has gone out, so the
 * request itself is not slowed down. Anything that fails stays queued for the
 * nightly retry. A no-op for an empty list.
 */
export function notifyAfterResponse(ids: readonly string[]): void {
  if (ids.length === 0) return;

  const send = async () => {
    try {
      await processEmailQueue({ ids: [...ids] });
    } catch (error) {
      logger.error("Failed to send queued notification emails", { error });
    }
  };

  try {
    after(send);
  } catch {
    // Outside a request scope (scripts, tests) there is nothing to defer to.
    void send();
  }
}
