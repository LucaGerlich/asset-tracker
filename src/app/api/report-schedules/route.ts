import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import {
  requireApiAuth,
  requireFeature,
  requirePermission,
  requireWritableOrg,
} from "@/lib/api-auth";
import { apiErrorResponse } from "@/lib/errors";
import { getOrganizationContext } from "@/lib/organization-context";
import {
  createReportScheduleSchema,
  updateReportScheduleSchema,
} from "@/lib/validation";
import { computeNextRunAt } from "@/lib/scheduled-reports";
import { logger } from "@/lib/logger";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireApiAuth();
    const orgCtx = await getOrganizationContext();
    const userId = orgCtx?.userId;

    if (!userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const schedules = await prisma.reportSchedule.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
    });

    return NextResponse.json(schedules);
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    logger.error("GET /api/report-schedules error", { error });
    return NextResponse.json(
      { error: "Failed to fetch report schedules" },
      { status: 500 },
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requirePermission("report:view");
    await requireWritableOrg(user);
    const orgCtx = await getOrganizationContext();
    const userId = orgCtx?.userId;
    const orgId = orgCtx?.organization?.id;

    if (!userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json();
    const validation = createReportScheduleSchema.safeParse(body);

    if (!validation.success) {
      return NextResponse.json(
        { error: "Validation failed", details: validation.error.issues },
        { status: 400 },
      );
    }

    const { reportType, frequency, format } = validation.data;

    // The TCO report carries TCO data, so subscribing needs the feature.
    if (reportType === "tco") {
      await requireFeature(user, "tco_dashboard");
    }

    // Prevent duplicate subscriptions
    const existing = await prisma.reportSchedule.findFirst({
      where: { userId, reportType, isActive: true },
    });
    if (existing) {
      return NextResponse.json(
        {
          error: "You already have an active subscription for this report type",
        },
        { status: 409 },
      );
    }

    const now = new Date();
    const schedule = await prisma.reportSchedule.create({
      data: {
        userId,
        organizationId: orgId ?? null,
        reportType,
        frequency,
        format,
        anchorDate: now,
        nextRunAt: computeNextRunAt(frequency, now),
      },
    });

    return NextResponse.json(schedule, { status: 201 });
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    logger.error("POST /api/report-schedules error", { error });
    return NextResponse.json(
      { error: "Failed to create report schedule" },
      { status: 500 },
    );
  }
}

export async function PUT(req: NextRequest) {
  try {
    const user = await requirePermission("report:view");
    await requireWritableOrg(user);
    const orgCtx = await getOrganizationContext();
    const userId = orgCtx?.userId;

    if (!userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json();
    const validation = updateReportScheduleSchema.safeParse(body);

    if (!validation.success) {
      return NextResponse.json(
        { error: "Validation failed", details: validation.error.issues },
        { status: 400 },
      );
    }

    const { id, isActive, frequency, format } = validation.data;

    // Ensure the schedule belongs to the user
    const existing = await prisma.reportSchedule.findFirst({
      where: { id, userId },
    });
    if (!existing) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    // Switching a TCO schedule back on is configuration; switching it off
    // stays possible without the feature.
    if (isActive === true && existing.reportType === "tco") {
      await requireFeature(user, "tco_dashboard");
    }

    const updateData: Record<string, unknown> = {};
    if (isActive !== undefined) updateData.isActive = isActive;
    if (frequency) {
      updateData.frequency = frequency;
      const now = new Date();
      updateData.anchorDate = now;
      updateData.nextRunAt = computeNextRunAt(frequency, now);
    }
    if (format) updateData.format = format;

    const updated = await prisma.reportSchedule.update({
      where: { id },
      data: updateData,
    });

    return NextResponse.json(updated);
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    logger.error("PUT /api/report-schedules error", { error });
    return NextResponse.json(
      { error: "Failed to update report schedule" },
      { status: 500 },
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const user = await requireApiAuth();
    await requireWritableOrg(user);
    const orgCtx = await getOrganizationContext();
    const userId = orgCtx?.userId;

    if (!userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const id = req.nextUrl.searchParams.get("id");
    if (!id) {
      return NextResponse.json({ error: "id required" }, { status: 400 });
    }

    // Ensure the schedule belongs to the user
    const existing = await prisma.reportSchedule.findFirst({
      where: { id, userId },
    });
    if (!existing) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    await prisma.reportSchedule.delete({ where: { id } });

    return NextResponse.json({ success: true });
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    logger.error("DELETE /api/report-schedules error", { error });
    return NextResponse.json(
      { error: "Failed to delete report schedule" },
      { status: 500 },
    );
  }
}
