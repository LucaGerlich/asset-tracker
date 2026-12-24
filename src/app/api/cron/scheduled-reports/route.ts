import { NextResponse } from "next/server";
import { isValidCronAuth } from "@/lib/cron-auth";
import { processScheduledReports } from "@/lib/scheduled-reports";
import { processEmailQueue } from "@/lib/email";
import { logger } from "@/lib/logger";

export async function GET(req: Request) {
  const authHeader = req.headers.get("authorization");
  const cronSecret = process.env.CRON_SECRET;

  if (!isValidCronAuth(authHeader, cronSecret)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const startedAt = Date.now();
    const result = await processScheduledReports();
    await processEmailQueue({ queuedSince: startedAt });

    return NextResponse.json(
      {
        success: true,
        ...result,
      },
      { status: 200 },
    );
  } catch (error) {
    logger.error("Cron scheduled-reports error", { error });
    return NextResponse.json(
      { error: "Failed to process scheduled reports" },
      { status: 500 },
    );
  }
}

export const dynamic = "force-dynamic";
export const maxDuration = 60;
