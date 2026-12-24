import { NextRequest, NextResponse } from "next/server";
import { requireApiAuth } from "@/lib/api-auth";
import { apiErrorResponse } from "@/lib/errors";
import prisma from "@/lib/prisma";
import { userPreferencesSchema, validateBody } from "@/lib/validation";

const DEFAULTS = {
  theme: "system",
  locale: "en",
  timezone: "UTC",
  currency: "USD",
  dateFormat: "MM/DD/YYYY",
  numberFormat: "1,234.56",
  pageSize: 20,
  onboardingCompleted: false,
  dashboardLayout: null,
  helpDismissed: null,
};

export async function GET() {
  try {
    const user = await requireApiAuth();

    const preferences = await prisma.user_preferences.findUnique({
      where: { userId: user.id },
    });

    if (!preferences) {
      return NextResponse.json(DEFAULTS);
    }

    return NextResponse.json(preferences);
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    return NextResponse.json(
      { error: "Failed to fetch preferences" },
      { status: 500 },
    );
  }
}

export async function PUT(request: NextRequest) {
  try {
    const user = await requireApiAuth();

    // Unknown keys are dropped; an absent key leaves the column as it is.
    const values = validateBody(userPreferencesSchema, await request.json());
    if (values instanceof NextResponse) return values;

    const preferences = await prisma.user_preferences.upsert({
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

    return NextResponse.json(preferences);
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    return NextResponse.json(
      { error: "Failed to update preferences" },
      { status: 500 },
    );
  }
}

export const dynamic = "force-dynamic";
