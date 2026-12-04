import { NextResponse } from "next/server";
import {
  requireApiAdmin,
  requireNotDemoMode,
  requireSuperAdmin,
  requireWritableOrg,
} from "@/lib/api-auth";
import { apiErrorResponse } from "@/lib/errors";
import { z } from "zod";
import {
  getGDPRSettings,
  saveAuditLogRetentionDays,
  MAX_AUDIT_LOG_RETENTION_DAYS,
  MIN_AUDIT_LOG_RETENTION_DAYS,
} from "@/lib/gdpr-settings";
import { logger } from "@/lib/logger";
import { auditSettingsChange } from "@/lib/audit-events";

const retentionSchema = z.object({
  auditLogRetentionDays: z
    .number()
    .int()
    .min(MIN_AUDIT_LOG_RETENTION_DAYS)
    .max(MAX_AUDIT_LOG_RETENTION_DAYS),
});

/**
 * GET /api/admin/gdpr/retention
 * Returns current GDPR retention settings (or defaults if none exist).
 * Readable by any org admin: the same values are already part of the
 * compliance report. Only the write is platform-level (see PUT).
 */
export async function GET() {
  try {
    await requireApiAdmin();
    const settings = await getGDPRSettings();
    return NextResponse.json(settings);
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    logger.error("GET /api/admin/gdpr/retention error", { error });
    return NextResponse.json(
      { error: "Failed to get retention settings" },
      { status: 500 },
    );
  }
}

/**
 * PUT /api/admin/gdpr/retention
 * Updates GDPR retention settings. The setting is shared by the whole
 * deployment and the retention cron applies it to every organization's audit
 * logs, so only a platform super-admin may change it.
 */
export async function PUT(req: Request) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;

    const user = await requireSuperAdmin();
    await requireWritableOrg(user);
    const parsed = retentionSchema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: `Audit log retention must be a whole number of days between ${MIN_AUDIT_LOG_RETENTION_DAYS} and ${MAX_AUDIT_LOG_RETENTION_DAYS}`,
        },
        { status: 400 },
      );
    }

    const updated = await saveAuditLogRetentionDays(
      parsed.data.auditLogRetentionDays,
    );

    await auditSettingsChange(user.id ?? null, "gdpr_retention", [
      "auditLogRetentionDays",
    ]);

    return NextResponse.json(updated);
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    logger.error("PUT /api/admin/gdpr/retention error", { error });
    return NextResponse.json(
      { error: "Failed to update retention settings" },
      { status: 500 },
    );
  }
}

export const dynamic = "force-dynamic";
