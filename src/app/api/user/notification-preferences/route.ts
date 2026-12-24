import { NextRequest, NextResponse } from "next/server";
import { requireApiAuth } from "@/lib/api-auth";
import { apiErrorResponse } from "@/lib/errors";
import prisma from "@/lib/prisma";
import { logger } from "@/lib/logger";
import { notificationPreferencesSchema, validateBody } from "@/lib/validation";

const DEFAULTS = {
  emailAssignments: true,
  emailUnassignments: true,
  emailLicenseExpiry: true,
  emailMaintenanceDue: true,
  emailLowStock: true,
  licenseExpiryDays: 30,
  maintenanceReminderDays: 7,
  lowStockThreshold: 10,
};

export async function GET() {
  try {
    const user = await requireApiAuth();

    const prefs = await prisma.notification_preferences.findUnique({
      where: { userId: user.id },
    });

    if (!prefs) {
      return NextResponse.json(DEFAULTS);
    }

    return NextResponse.json(prefs);
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    logger.error("GET /api/user/notification-preferences error", { error });
    return NextResponse.json(
      { error: "Failed to fetch notification preferences" },
      { status: 500 },
    );
  }
}

export async function PUT(request: NextRequest) {
  try {
    const user = await requireApiAuth();

    const values = validateBody(
      notificationPreferencesSchema,
      await request.json(),
    );
    if (values instanceof NextResponse) return values;

    const prefs = await prisma.notification_preferences.upsert({
      where: { userId: user.id },
      create: {
        userId: user.id,
        ...values,
        updatedAt: new Date(),
      },
      update: {
        ...values,
        updatedAt: new Date(),
      },
    });

    return NextResponse.json(prefs);
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    logger.error("PUT /api/user/notification-preferences error", { error });
    return NextResponse.json(
      { error: "Failed to update notification preferences" },
      { status: 500 },
    );
  }
}

export const dynamic = "force-dynamic";
