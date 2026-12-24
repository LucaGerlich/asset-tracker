import { NextRequest, NextResponse } from "next/server";
import {
  requireApiAuth,
  requireNotDemoMode,
  requireWritableOrg,
} from "@/lib/api-auth";
import { apiErrorResponse } from "@/lib/errors";
import prisma from "@/lib/prisma";
import { logger } from "@/lib/logger";
import { readOptionalJson } from "@/lib/validation";

// PATCH /api/notifications/[id] - Mark a notification as read
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;

    const user = await requireApiAuth();
    await requireWritableOrg(user);

    const { id } = await params;
    const body = ((await readOptionalJson(request)) ?? {}) as {
      read?: unknown;
    };

    // Reading never changes the email status; only readAt moves. Without a
    // `read` field the request means "mark as read".
    if (body.read !== undefined && typeof body.read !== "boolean") {
      return NextResponse.json(
        { error: "Invalid read value" },
        { status: 400 },
      );
    }
    const read = body.read ?? true;

    // Verify the notification belongs to the user
    const notification = await prisma.notification_queue.findFirst({
      where: {
        id,
        userId: user.id!,
        dismissedAt: null,
      },
    });

    if (!notification) {
      return NextResponse.json(
        { error: "Notification not found" },
        { status: 404 },
      );
    }

    const updated = await prisma.notification_queue.update({
      where: { id },
      data: { readAt: read ? new Date() : null },
    });

    return NextResponse.json(updated);
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    logger.error("Error updating notification", { error });
    return NextResponse.json(
      { error: "Failed to update notification" },
      { status: 500 },
    );
  }
}

// DELETE /api/notifications/[id] - Dismiss a specific notification
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;

    const user = await requireApiAuth();
    await requireWritableOrg(user);

    const { id } = await params;

    // Verify the notification belongs to the user
    const notification = await prisma.notification_queue.findFirst({
      where: {
        id,
        userId: user.id!,
        dismissedAt: null,
      },
    });

    if (!notification) {
      return NextResponse.json(
        { error: "Notification not found" },
        { status: 404 },
      );
    }

    await prisma.notification_queue.update({
      where: { id },
      data: { dismissedAt: new Date() },
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    logger.error("Error deleting notification", { error });
    return NextResponse.json(
      { error: "Failed to delete notification" },
      { status: 500 },
    );
  }
}
