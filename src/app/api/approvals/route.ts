import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import {
  requirePermission,
  requireNotDemoMode,
  requireWritableOrg,
  hasEffectivePermission,
} from "@/lib/api-auth";
import { apiErrorResponse } from "@/lib/errors";
import { hasPermission } from "@/lib/rbac";
import { createAuditLog, AUDIT_ACTIONS } from "@/lib/audit-log";
import { validateBody, createApprovalSchema } from "@/lib/validation";
import { logger } from "@/lib/logger";
import { notifyApprovalRequested } from "@/lib/notifications";
import { notifyEvent } from "@/lib/email";
import {
  parsePaginationParams,
  buildPrismaArgs,
  buildPaginatedResponse,
} from "@/lib/pagination";

const APPROVAL_SORT_FIELDS = ["status", "createdAt"];

export async function GET(req: NextRequest) {
  try {
    const user = await requirePermission("reservation:view");
    // Addresses belong to the user list; everyone else gets names.
    const showEmail = await hasEffectivePermission(user, "user:view");

    const searchParams = req.nextUrl.searchParams;
    const status = searchParams.get("status");
    const requesterId = searchParams.get("requesterId");

    // Tenant isolation: only approvals raised by users in the caller's org.
    const where: Record<string, unknown> = {
      requester: { organizationId: user.organizationId ?? null },
    };

    if (status) where.status = status;
    if (requesterId) where.requesterId = requesterId;

    // Non-admin users without reservation:approve can only see their own approval requests
    const canApprove =
      user.isAdmin ||
      (user.id ? await hasPermission(user.id, "reservation:approve") : false);
    if (!canApprove) {
      where.requesterId = user.id!;
    }

    const include = {
      requester: {
        select: {
          userid: true,
          firstname: true,
          lastname: true,
          email: showEmail,
        },
      },
      approver: {
        select: {
          userid: true,
          firstname: true,
          lastname: true,
          email: showEmail,
        },
      },
    };

    // If no `page` param, return all results for backward compatibility
    if (!searchParams.has("page")) {
      const approvals = await prisma.approvalRequest.findMany({
        where,
        include,
        orderBy: { createdAt: "desc" },
      });
      return NextResponse.json(approvals);
    }

    // Paginated path
    const params = parsePaginationParams(searchParams);
    const prismaArgs = buildPrismaArgs(params, APPROVAL_SORT_FIELDS, "id", {
      createdAt: "desc",
    });

    const [approvals, total] = await Promise.all([
      prisma.approvalRequest.findMany({ where, include, ...prismaArgs }),
      prisma.approvalRequest.count({ where }),
    ]);

    return NextResponse.json(buildPaginatedResponse(approvals, total, params), {
      status: 200,
    });
  } catch (e: unknown) {
    const denied = apiErrorResponse(e);
    if (denied) return denied;
    const error = e as Error;
    logger.error("GET /api/approvals error", { error });

    return NextResponse.json(
      { error: "Failed to fetch approvals" },
      { status: 500 },
    );
  }
}

/**
 * Whether the entity an approval request points at belongs to the caller's
 * organization. None of these models has its own organizationId, so each is
 * scoped through its asset or its requesting user.
 */
async function approvalEntityInOrg(
  entityType: "reservation" | "asset_request" | "transfer",
  id: string,
  organizationId: string | null | undefined,
): Promise<boolean> {
  const orgId = organizationId ?? null;
  const select = { id: true } as const;
  const found =
    entityType === "reservation"
      ? await prisma.assetReservation.findFirst({
          where: { id, asset: { organizationId: orgId } },
          select,
        })
      : entityType === "transfer"
        ? await prisma.assetTransfer.findFirst({
            where: { id, asset: { organizationId: orgId } },
            select,
          })
        : await prisma.itemRequest.findFirst({
            where: { id, user: { organizationId: orgId } },
            select,
          });
  return found !== null;
}

// POST /api/approvals - Create a new approval request
export async function POST(req: NextRequest) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;

    const user = await requirePermission("reservation:create");
    await requireWritableOrg(user);

    const body = await req.json();
    const validated = validateBody(createApprovalSchema, body);
    if (validated instanceof NextResponse) return validated;

    const { entityType, entityId, notes } = validated;

    if (
      !(await approvalEntityInOrg(entityType, entityId, user.organizationId))
    ) {
      return NextResponse.json({ error: "Entity not found" }, { status: 404 });
    }

    const approval = await prisma.approvalRequest.create({
      data: {
        entityType,
        entityId,
        requesterId: user.id!,
        notes: notes || null,
        status: "pending",
      },
      include: {
        requester: {
          select: {
            userid: true,
            firstname: true,
            lastname: true,
            email: true,
          },
        },
        approver: {
          select: {
            userid: true,
            firstname: true,
            lastname: true,
            email: true,
          },
        },
      },
    });

    await createAuditLog({
      userId: user.id!,
      action: AUDIT_ACTIONS.REQUEST,
      entity: "ApprovalRequest",
      entityId: approval.id,
      details: { entityType, entityId },
    });

    await notifyEvent("approval request", () =>
      notifyApprovalRequested({
        entityType,
        note: notes || null,
        requesterId: user.id!,
        requesterName:
          `${approval.requester.firstname} ${approval.requester.lastname}`.trim(),
        organizationId: user.organizationId ?? null,
      }),
    );

    return NextResponse.json(approval, { status: 201 });
  } catch (e: unknown) {
    const denied = apiErrorResponse(e);
    if (denied) return denied;
    const error = e as Error;
    logger.error("POST /api/approvals error", { error });

    return NextResponse.json(
      { error: "Failed to create approval request" },
      { status: 500 },
    );
  }
}

export const dynamic = "force-dynamic";
