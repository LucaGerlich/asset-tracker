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

/**
 * Queue the notifications of an event and send them after the response. A
 * failure is logged and never reaches the caller: the change that triggered the
 * notification has already been saved and must not fail because of it.
 */
export async function notifyEvent(
  label: string,
  queue: () => Promise<readonly string[]>,
): Promise<void> {
  try {
    notifyAfterResponse(await queue());
  } catch (error) {
    logger.error(`Failed to queue ${label} notification`, { error });
  }
}
