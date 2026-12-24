import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { requirePermission } from "@/lib/api-auth";
import { apiErrorResponse } from "@/lib/errors";
import { buildAuditLogWhere } from "@/lib/audit-log-query";
import { buildExportResponse, type ExportColumn } from "@/lib/export";
import { logger } from "@/lib/logger";

/** Most entries one export holds, the newest first. */
const MAX_AUDIT_EXPORT_ROWS = 10_000;

const COLUMNS: ExportColumn[] = [
  { key: "date", header: "Date (UTC)" },
  { key: "user", header: "User" },
  { key: "action", header: "Action" },
  { key: "entity", header: "Entity" },
  { key: "entityId", header: "Entity ID" },
  { key: "ipAddress", header: "IP Address" },
  { key: "userAgent", header: "User Agent" },
  { key: "details", header: "Details" },
];

export async function GET(req: Request) {
  try {
    // Two calls: one call with both would accept either of them.
    await requirePermission("report:export");
    const user = await requirePermission("audit:view");

    const { searchParams } = new URL(req.url);
    const format = searchParams.get("format") ?? "csv";
    if (format !== "csv" && format !== "xlsx") {
      return NextResponse.json(
        { error: "Invalid format. Must be csv or xlsx" },
        { status: 400 },
      );
    }

    // A caller without an organization owns no audit logs. Never drop the
    // filter: it would list every organization's trail.
    const orgId = user.organizationId;
    const filter = await buildAuditLogWhere(searchParams, orgId ?? "");
    if ("error" in filter) {
      return NextResponse.json({ error: filter.error }, { status: 400 });
    }

    const [logs, total] = orgId
      ? await Promise.all([
          prisma.audit_logs.findMany({
            where: filter.where,
            orderBy: [{ createdAt: "desc" }, { id: "asc" }],
            take: MAX_AUDIT_EXPORT_ROWS,
            include: {
              user: { select: { firstname: true, lastname: true } },
            },
          }),
          prisma.audit_logs.count({ where: filter.where }),
        ])
      : [[], 0];

    const rows = logs.map((log) => ({
      date: log.createdAt.toISOString().slice(0, 19).replace("T", " "),
      user: log.user ? `${log.user.firstname} ${log.user.lastname}` : "System",
      action: log.action,
      entity: log.entity,
      entityId: log.entityId,
      ipAddress: log.ipAddress,
      userAgent: log.userAgent,
      details: log.details,
    }));

    const response = await buildExportResponse(
      rows,
      COLUMNS,
      format,
      `audit-logs-${new Date().toISOString().split("T")[0]}`,
      "Audit Logs",
    );
    if (total > MAX_AUDIT_EXPORT_ROWS) {
      response.headers.set("X-Export-Truncated", "true");
      response.headers.set("X-Export-Total", String(total));
      response.headers.set("X-Export-Limit", String(MAX_AUDIT_EXPORT_ROWS));
    }
    return response;
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    logger.error("GET /api/admin/audit-logs/export error", { error });
    return NextResponse.json(
      { error: "Failed to export audit logs" },
      { status: 500 },
    );
  }
}

export const dynamic = "force-dynamic";
