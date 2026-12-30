import { NextResponse } from "next/server";
import { apiErrorResponse } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { requireExportAdmin } from "@/lib/organization-export/access";
import { summarizeExport } from "@/lib/organization-export/summary";

export const dynamic = "force-dynamic";

/** What "Export everything" offers: the data and the parts of the files. */
export async function GET(req: Request) {
  try {
    const actor = await requireExportAdmin(req);
    if (actor instanceof NextResponse) return actor;
    const summary = await summarizeExport(actor.organizationId);
    return NextResponse.json(summary, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    logger.error("Organization export list failed", { error });
    return NextResponse.json(
      { error: "Failed to list the export", code: "internal_error" },
      { status: 500 },
    );
  }
}
