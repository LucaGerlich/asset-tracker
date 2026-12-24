import { scheduleChanges } from "@/lib/maintenance-schedule";
import { createAuditLog, AUDIT_ACTIONS, AUDIT_ENTITIES } from "@/lib/audit-log";
import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import {
  requireApiAuth,
  requirePermission,
  requireNotDemoMode,
  requireWritableOrg,
  requireEffectivePermission,
} from "@/lib/api-auth";
import { apiErrorResponse } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { validateBody, updateMaintenanceSchema } from "@/lib/validation";

interface RouteParams {
  params: Promise<{ id: string }>;
}

const notFound = () =>
  NextResponse.json(
    { error: "Maintenance schedule not found" },
    { status: 404 },
  );

export async function GET(req: NextRequest, { params }: RouteParams) {
  try {
    const user = await requireApiAuth();
    await requireEffectivePermission(user, "asset:edit");

    const { id } = await params;

    // A caller without an organization owns no schedules. Never drop the
    // filter: it would reach every tenant's schedules.
    const orgId = user.organizationId;
    if (!orgId) return notFound();

    const schedule = await prisma.maintenance_schedules.findFirst({
      where: { id, asset: { organizationId: orgId } },
      include: {
        asset: {
          select: { assetid: true, assetname: true },
        },
        user: {
          select: { userid: true, firstname: true, lastname: true },
        },
        maintenance_logs: {
          include: {
            user: {
              select: { userid: true, firstname: true, lastname: true },
            },
          },
          orderBy: { completedAt: "desc" },
        },
      },
    });

    if (!schedule) return notFound();

    return NextResponse.json(schedule);
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    logger.error("Error fetching maintenance schedule", { error });
    return NextResponse.json(
      { error: "Failed to fetch maintenance schedule" },
      { status: 500 },
    );
  }
}

// PUT: Update a maintenance schedule
export async function PUT(req: NextRequest, { params }: RouteParams) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;

    const user = await requirePermission("asset:edit");
    await requireWritableOrg(user);

    const { id } = await params;
    const body = validateBody(updateMaintenanceSchema, await req.json());
    if (body instanceof NextResponse) return body;

    const orgId = user.organizationId;
    if (!orgId) return notFound();

    const existing = await prisma.maintenance_schedules.findFirst({
      where: { id, asset: { organizationId: orgId } },
      include: {
        asset: { select: { assetname: true } },
        user: { select: { firstname: true, lastname: true } },
      },
    });

    if (!existing) return notFound();

    const updateData: Record<string, unknown> = {
      updatedAt: new Date(),
    };

    if (body.title !== undefined) updateData.title = body.title;
    if (body.description !== undefined)
      updateData.description = body.description;
    if (body.frequency !== undefined) updateData.frequency = body.frequency;
    if (body.nextDueDate !== undefined) {
      const nextDueDate = new Date(body.nextDueDate);
      updateData.nextDueDate = nextDueDate;
      // A different date starts a new series; the same one sent back does not.
      if (nextDueDate.getTime() !== existing.nextDueDate?.getTime()) {
        updateData.startDate = nextDueDate;
      }
    }
    if (body.assignedTo !== undefined) {
      // The assignee is emailed on completion: it must be a user of this org.
      let assigneeId: string | null = null;
      if (body.assignedTo) {
        const assignee = await prisma.user.findFirst({
          where: { userid: body.assignedTo, organizationId: orgId },
          select: { userid: true },
        });
        if (!assignee) {
          return NextResponse.json(
            { error: "Assigned user not found" },
            { status: 404 },
          );
        }
        assigneeId = assignee.userid;
      }
      updateData.assignedTo = assigneeId;
    }
    if (body.estimatedCost !== undefined)
      updateData.estimatedCost = body.estimatedCost;
    if (body.isActive !== undefined) updateData.isActive = body.isActive;
    if (body.assetId !== undefined) {
      // Verify asset exists and belongs to admin's org
      const asset = await prisma.asset.findFirst({
        where: { assetid: body.assetId, organizationId: orgId },
      });
      if (!asset) {
        return NextResponse.json({ error: "Asset not found" }, { status: 404 });
      }
      updateData.assetId = asset.assetid;
    }

    const schedule = await prisma.maintenance_schedules.update({
      where: { id: existing.id },
      data: updateData,
      include: {
        asset: {
          select: { assetid: true, assetname: true },
        },
        user: {
          select: { userid: true, firstname: true, lastname: true },
        },
      },
    });

    const changes = scheduleChanges(existing, schedule);
    if (Object.keys(changes).length > 0) {
      await createAuditLog({
        userId: user.id ?? null,
        action: AUDIT_ACTIONS.UPDATE,
        entity: AUDIT_ENTITIES.MAINTENANCE,
        entityId: existing.id,
        details: {
          title: schedule.title,
          asset: schedule.asset?.assetname,
          assetId: schedule.asset?.assetid,
          changes,
        },
      });
    }

    return NextResponse.json(schedule);
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    logger.error("Error updating maintenance schedule", { error });
    return NextResponse.json(
      { error: "Failed to update maintenance schedule" },
      { status: 500 },
    );
  }
}

export async function DELETE(req: NextRequest, { params }: RouteParams) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;

    const user = await requirePermission("asset:edit");
    await requireWritableOrg(user);

    const { id } = await params;

    const orgId = user.organizationId;
    if (!orgId) return notFound();

    const existing = await prisma.maintenance_schedules.findFirst({
      where: { id, asset: { organizationId: orgId } },
      include: { asset: { select: { assetid: true, assetname: true } } },
    });

    if (!existing) return notFound();

    await prisma.maintenance_schedules.delete({
      where: { id },
    });

    await createAuditLog({
      userId: user.id ?? null,
      action: AUDIT_ACTIONS.DELETE,
      entity: AUDIT_ENTITIES.MAINTENANCE,
      entityId: existing.id,
      details: {
        title: existing.title,
        asset: existing.asset?.assetname,
        assetId: existing.asset?.assetid,
      },
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    logger.error("Error deleting maintenance schedule", { error });
    return NextResponse.json(
      { error: "Failed to delete maintenance schedule" },
      { status: 500 },
    );
  }
}

export const dynamic = "force-dynamic";
