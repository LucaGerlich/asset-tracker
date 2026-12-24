import { NextResponse } from "next/server";
import { isValidCronAuth } from "@/lib/cron-auth";
import { runScheduledWorkflows } from "@/lib/workflow-engine";
import { dispatchAssetEvents } from "@/lib/asset-events";
import { processEmailQueue } from "@/lib/email";
import { announceExpiringLicences } from "@/lib/licence-expiry-events";
import { logger } from "@/lib/logger";

/**
 * Cron endpoint for running scheduled workflow checks.
 * Secured by CRON_SECRET header (for external cron services like Vercel Cron).
 *
 * Usage: GET /api/cron/workflows
 * Header: Authorization: Bearer <CRON_SECRET>
 */
export async function GET(req: Request) {
  const authHeader = req.headers.get("authorization");
  const cronSecret = process.env.CRON_SECRET;

  if (!isValidCronAuth(authHeader, cronSecret)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const startedAt = Date.now();
    const results = [
      // Changes that were not processed right after their request.
      ...(await dispatchAssetEvents()),
      ...(await runScheduledWorkflows()),
    ];
    // What the rules queued goes out now, not with tomorrow's mail job.
    await processEmailQueue({ queuedSince: startedAt });
    await announceExpiringLicences();
    return NextResponse.json({ success: true, results }, { status: 200 });
  } catch (error) {
    logger.error("Cron workflows error", { error });
    return NextResponse.json(
      { error: "Failed to run workflows" },
      { status: 500 },
    );
  }
}

export const dynamic = "force-dynamic";
export const maxDuration = 60;
