import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import {
  requirePermission,
  requireNotDemoMode,
  requireFeature,
  requireWritableOrg,
} from "@/lib/api-auth";
import { apiErrorResponse } from "@/lib/errors";
import { createAuditLog } from "@/lib/audit-log";
import {
  getOrganizationContext,
  scopeToOrganization,
} from "@/lib/organization-context";
import { logger } from "@/lib/logger";
import { moveRequest } from "@/lib/procurement-status";
import { notifyProcurementSubmitted } from "@/lib/notifications";
import { notifyEvent } from "@/lib/email";

interface RouteParams {
  params: Promise<{ id: string }>;
}

// POST /api/procurement/requests/[id]/submit - Submit a draft request for approval
export async function POST(req: NextRequest, { params }: RouteParams) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;

    const { id } = await params;
    const user = await requirePermission("procurement:create");
    await requireWritableOrg(user);
    await requireFeature(user, "procurement");

    const orgContext = await getOrganizationContext();
    const orgId = orgContext?.organization?.id;

    const existing = await prisma.purchaseRequest.findFirst({
      where: scopeToOrganization({ id }, orgId),
      include: { _count: { select: { items: true } } },
    });

    if (!existing) {
      return NextResponse.json(
        { error: "Purchase request not found" },
        { status: 404 },
      );
    }

    // Only the requester can submit
    if (existing.requesterId !== user.id) {
      return NextResponse.json(
        { error: "Only the requester can submit this request" },
        { status: 403 },
      );
    }

    if (existing._count.items === 0) {
      return NextResponse.json(
        { error: "Cannot submit a request with no items" },
        { status: 400 },
      );
    }

    const conflict = await moveRequest(
      scopeToOrganization({ id }, orgId),
      "draft",
      { status: "pending_approval" },
    );
    if (conflict) return conflict;

    const updatedRequest = await prisma.purchaseRequest.findUniqueOrThrow({
      where: { id },
      include: {
        requester: {
          select: {
            userid: true,
            firstname: true,
            lastname: true,
            email: true,
          },
        },
        _count: { select: { items: true } },
      },
    });

    await createAuditLog({
      userId: user.id!,
      action: "SUBMIT",
      entity: "purchase_request",
      entityId: id,
      details: {
        title: existing.title,
      },
    });

    await notifyEvent("purchase request submitted", () =>
      notifyProcurementSubmitted({
        title: existing.title,
        priority: existing.priority,
        itemCount: existing._count.items,
        requesterId: user.id!,
        requesterName:
          `${updatedRequest.requester.firstname} ${updatedRequest.requester.lastname}`.trim(),
        organizationId: existing.organizationId,
      }),
    );

    return NextResponse.json(updatedRequest);
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    logger.error("POST /api/procurement/requests/[id]/submit error", { error });
    return NextResponse.json(
      { error: "Failed to submit purchase request" },
      { status: 500 },
    );
  }
}

export const dynamic = "force-dynamic";
