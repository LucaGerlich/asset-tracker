import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import {
  requirePermission,
  requireNotDemoMode,
  requireWritableOrg,
  hasEffectivePermission,
} from "@/lib/api-auth";
import {
  maskLicenceKey,
  openLicenceKey,
  presentLicenceRow,
} from "@/lib/licence-key";
import { apiErrorResponse } from "@/lib/errors";
import { createAuditLog, AUDIT_ACTIONS, AUDIT_ENTITIES } from "@/lib/audit-log";
import { triggerWebhook } from "@/lib/webhooks";
import { notifyIntegrations } from "@/lib/integrations/slack-teams";
import { logger, logCatchError } from "@/lib/logger";
import { getOrganizationContext } from "@/lib/organization-context";
import { closeHeldRequests, holdsItem } from "@/lib/request-items";

// GET /api/licence/seats/[id]
export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const viewer = await requirePermission("license:view");
    // Addresses belong to the user list; everyone else gets names.
    const showEmail = await hasEffectivePermission(viewer, "user:view");
    const canViewKey = await hasEffectivePermission(viewer, "license:edit");

    const { id } = await params;
    const orgCtx = await getOrganizationContext();
    const orgId = orgCtx?.organization?.id;

    const assignment = await prisma.licenceSeatAssignment.findUnique({
      where: { id },
      include: {
        user: {
          select: {
            userid: true,
            firstname: true,
            lastname: true,
            email: showEmail,
          },
        },
        assignedByUser: {
          select: {
            userid: true,
            firstname: true,
            lastname: true,
            email: showEmail,
          },
        },
        licence: {
          select: {
            licenceid: true,
            licencekey: true,
            seatCount: true,
            organizationId: true,
          },
        },
      },
    });

    if (!assignment) {
      return NextResponse.json(
        { error: "Seat assignment not found" },
        { status: 404 },
      );
    }

    // Verify the parent licence belongs to the user's organization
    if ((assignment.licence.organizationId ?? null) !== (orgId ?? null)) {
      return NextResponse.json(
        { error: "Seat assignment not found" },
        { status: 404 },
      );
    }

    return NextResponse.json(
      {
        ...assignment,
        licence: presentLicenceRow(assignment.licence, canViewKey),
      },
      { status: 200 },
    );
  } catch (e: any) {
    const denied = apiErrorResponse(e);
    if (denied) return denied;
    logger.error("GET /api/licence/seats/[id] error", { error: e });

    return NextResponse.json(
      { error: "Failed to fetch seat assignment" },
      { status: 500 },
    );
  }
}

// DELETE /api/licence/seats/[id] — Unassign seat (soft-delete)
export async function DELETE(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;
    const admin = await requirePermission("license:assign");
    await requireWritableOrg(admin);

    const { id } = await params;
    const orgCtx = await getOrganizationContext();
    const orgId = orgCtx?.organization?.id;

    const existing = await prisma.licenceSeatAssignment.findUnique({
      where: { id },
      include: {
        user: {
          select: {
            userid: true,
            firstname: true,
            lastname: true,
          },
        },
        licence: {
          select: {
            licenceid: true,
            licencekey: true,
            organizationId: true,
          },
        },
      },
    });

    if (!existing) {
      return NextResponse.json(
        { error: "Seat assignment not found" },
        { status: 404 },
      );
    }

    // Verify the parent licence belongs to the user's organization
    if ((existing.licence.organizationId ?? null) !== (orgId ?? null)) {
      return NextResponse.json(
        { error: "Seat assignment not found" },
        { status: 404 },
      );
    }

    if (existing.unassignedAt) {
      return NextResponse.json(
        { error: "Seat assignment is already unassigned" },
        { status: 400 },
      );
    }

    // Soft-delete: set unassignedAt
    const updated = await prisma.$transaction(async (tx) => {
      const released = await tx.licenceSeatAssignment.update({
        where: { id },
        data: {
          unassignedAt: new Date(),
        },
      });
      const { licenceId, userId } = existing;
      if (!(await holdsItem(tx, "licence", licenceId, userId))) {
        await closeHeldRequests(tx, {
          entityType: "licence",
          entityId: licenceId,
          userId,
        });
      }
      return released;
    });

    await createAuditLog({
      userId: admin.id ?? null,
      action: AUDIT_ACTIONS.UNASSIGN,
      entity: AUDIT_ENTITIES.LICENCE_SEAT,
      entityId: id,
      details: {
        licenceId: existing.licenceId,
        userId: existing.userId,
        seatNumber: existing.seatNumber,
      },
    });

    const userName =
      `${existing.user.firstname ?? ""} ${existing.user.lastname ?? ""}`.trim();

    triggerWebhook(
      "license.seat_unassigned",
      {
        assignmentId: id,
        licenceId: existing.licenceId,
        userId: existing.userId,
        seatNumber: existing.seatNumber,
        userName,
        licenceName: maskLicenceKey(
          openLicenceKey(existing.licence.licencekey),
        ),
      },
      existing.licence.organizationId,
    ).catch(() => {});

    // Slack/Teams notifications
    notifyIntegrations("license.seat_unassigned", {
      assignmentId: id,
      licenceId: existing.licenceId,
      userId: existing.userId,
      seatNumber: existing.seatNumber,
      userName,
      licenceName: maskLicenceKey(openLicenceKey(existing.licence.licencekey)),
    }).catch(logCatchError("Integration notification failed"));

    return NextResponse.json(updated, { status: 200 });
  } catch (e: any) {
    const denied = apiErrorResponse(e);
    if (denied) return denied;
    logger.error("DELETE /api/licence/seats/[id] error", { error: e });

    if (e.code === "P2025") {
      return NextResponse.json(
        { error: "Seat assignment not found" },
        { status: 404 },
      );
    }

    return NextResponse.json(
      { error: "Failed to unassign licence seat" },
      { status: 500 },
    );
  }
}

export const dynamic = "force-dynamic";
