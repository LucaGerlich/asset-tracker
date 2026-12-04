import { NextResponse } from "next/server";
import { z } from "zod";
import prisma from "@/lib/prisma";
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

    // Scope audit logs to the caller's organization through the user relation
    const where: Record<string, unknown> = { user: { organizationId: orgId } };

    const userId = searchParams.get("userId");
    if (userId) {
      if (!z.guid().safeParse(userId).success) {
        return NextResponse.json({ error: "Invalid userId" }, { status: 400 });
      }
      where.userId = userId;
    }

    const entity = searchParams.get("entity");
    if (entity) {
      where.entity = entity;
    }

    const action = searchParams.get("action");
    if (action) {
      where.action = action;
    }

    const dateFrom = searchParams.get("dateFrom");
    const dateTo = searchParams.get("dateTo");
    if (dateFrom || dateTo) {
      const createdAt: Record<string, Date> = {};
      if (dateFrom) {
        const startDate = new Date(dateFrom);
        if (Number.isNaN(startDate.getTime())) {
          return NextResponse.json(
            { error: "Invalid dateFrom" },
            { status: 400 },
          );
        }
        createdAt.gte = startDate;
      }
      if (dateTo) {
        // Include the entire end day
        const endDate = new Date(dateTo);
        if (Number.isNaN(endDate.getTime())) {
          return NextResponse.json(
            { error: "Invalid dateTo" },
            { status: 400 },
          );
        }
        endDate.setHours(23, 59, 59, 999);
        createdAt.lte = endDate;
      }
      where.createdAt = createdAt;
    }

    // Search across entity, details, action and user names. entityId is a
    // uuid column: a text match on it fails in the database, so it is only
    // matched exactly, and only when the term is a uuid.
    if (params.search) {
      const idMatch = z.guid().safeParse(params.search.trim());
      where.OR = [
        ...(idMatch.success ? [{ entityId: idMatch.data.toLowerCase() }] : []),
        { entity: { contains: params.search, mode: "insensitive" } },
        { details: { contains: params.search, mode: "insensitive" } },
        { action: { contains: params.search, mode: "insensitive" } },
        {
          user: {
            OR: [
              { firstname: { contains: params.search, mode: "insensitive" } },
              { lastname: { contains: params.search, mode: "insensitive" } },
            ],
          },
        },
      ];
    }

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
