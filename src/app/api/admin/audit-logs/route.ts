import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { buildAuditLogWhere } from "@/lib/audit-log-query";
import { requirePermission } from "@/lib/api-auth";
import { apiErrorResponse } from "@/lib/errors";
import {
  parsePaginationParams,
  buildPrismaArgs,
  buildPaginatedResponse,
} from "@/lib/pagination";
import { logger } from "@/lib/logger";

const AUDIT_LOG_SORT_FIELDS = [
  "createdAt",
  "action",
  "entity",
  "entityId",
  "userId",
];

export async function GET(req: Request) {
  try {
    const user = await requirePermission("audit:view");

    const { searchParams } = new URL(req.url);
    const params = parsePaginationParams(searchParams);

    // Default sort by createdAt desc if none specified
    if (!params.sortBy) {
      params.sortBy = "createdAt";
      params.sortOrder = "desc";
    }

    const prismaArgs = buildPrismaArgs(params, AUDIT_LOG_SORT_FIELDS, "id", {
      createdAt: "desc",
    });

    // A caller without an organization owns no audit logs. Never drop the
    // filter: it would list every organization's trail.
    const orgId = user.organizationId;
    if (!orgId) {
      return NextResponse.json(buildPaginatedResponse([], 0, params), {
        status: 200,
      });
    }

    const filter = await buildAuditLogWhere(searchParams, orgId);
    if ("error" in filter) {
      return NextResponse.json({ error: filter.error }, { status: 400 });
    }
    const { where } = filter;

    const [logs, total] = await Promise.all([
      prisma.audit_logs.findMany({
        where,
        ...prismaArgs,
        include: {
          user: {
            select: {
              userid: true,
              firstname: true,
              lastname: true,
            },
          },
        },
      }),
      prisma.audit_logs.count({ where }),
    ]);

    return NextResponse.json(buildPaginatedResponse(logs, total, params), {
      status: 200,
    });
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    logger.error("GET /api/admin/audit-logs error", { error });
    return NextResponse.json(
      { error: "Failed to fetch audit logs" },
      { status: 500 },
    );
  }
}

export const dynamic = "force-dynamic";
