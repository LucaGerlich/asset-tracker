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
import { rejectPurchaseSchema } from "@/lib/validation";
import { moveRequest } from "@/lib/procurement-status";
import { notifyProcurementDecision } from "@/lib/notifications";
import { notifyEvent } from "@/lib/email";

interface RouteParams {
  params: Promise<{ id: string }>;
}

// POST /api/procurement/requests/[id]/reject - Reject a purchase request
export async function POST(req: NextRequest, { params }: RouteParams) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;

    const { id } = await params;
    const user = await requirePermission("procurement:approve");
    await requireWritableOrg(user);
    await requireFeature(user, "procurement");

    const orgContext = await getOrganizationContext();
    const orgId = orgContext?.organization?.id;

    const existing = await prisma.purchaseRequest.findFirst({
      where: scopeToOrganization({ id }, orgId),
    });

    if (!existing) {
      return NextResponse.json(
        { error: "Purchase request not found" },
        { status: 404 },
      );
    }

    const parsed = rejectPurchaseSchema.safeParse((await req.json()) ?? {});
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0].message },
        { status: 400 },
      );
    }
    const { reason } = parsed.data;

    const conflict = await moveRequest(
      scopeToOrganization({ id }, orgId),
      "pending_approval",
      {
        status: "cancelled",
        notes: existing.notes
          ? `${existing.notes}\n\nRejection reason: ${reason}`
          : `Rejection reason: ${reason}`,
      },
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
      },
    });

    await createAuditLog({
      userId: user.id!,
      action: "REJECT",
      entity: "purchase_request",
      entityId: id,
      details: {
        title: existing.title,
        reason,
      },
    });

    await notifyEvent("purchase request decision", () =>
      notifyProcurementDecision({
        title: existing.title,
        status: "rejected",
        note: reason,
        requesterId: existing.requesterId,
        deciderId: user.id!,
        deciderName: user.name || "An approver",
        organizationId: existing.organizationId,
      }),
    );

    return NextResponse.json(updatedRequest);
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    logger.error("POST /api/procurement/requests/[id]/reject error", { error });
    return NextResponse.json(
      { error: "Failed to reject purchase request" },
      { status: 500 },
    );
  }
}

export const dynamic = "force-dynamic";
