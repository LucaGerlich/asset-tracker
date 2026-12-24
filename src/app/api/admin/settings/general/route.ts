import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import {
  requireNotDemoMode,
  requireSuperAdmin,
  requireWritableOrg,
} from "@/lib/api-auth";
import { apiErrorResponse } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { auditSettingsChange } from "@/lib/audit-events";

export async function POST(req: Request) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;

    const user = await requireSuperAdmin();
    await requireWritableOrg(user);

    const body = (await req.json()) ?? {};
    const {
      companyName,
      companyLogo,
      timezone,
      dateFormat,
      currency,
      defaultLanguage,
      enableDemoMode,
      requireStrongPasswords,
      allowSelfRegistration,
      maintenanceMode,
    } = body;

    const booleans = {
      enableDemoMode,
      requireStrongPasswords,
      allowSelfRegistration,
      maintenanceMode,
    };
    // Every field is optional so a client can save just the settings it
    // shows; a field that is present must have the right type.
    if (
      Object.values(booleans).some(
        (value) => value !== undefined && typeof value !== "boolean",
      )
    ) {
      return NextResponse.json(
        { error: "Invalid boolean values provided" },
        { status: 400 },
      );
    }

    const stringFields = {
      company_name: companyName,
      company_logo: companyLogo,
      timezone,
      date_format: dateFormat,
      currency,
      default_language: defaultLanguage,
    };
    if (
      Object.values(stringFields).some(
        (value) => value !== undefined && typeof value !== "string",
      )
    ) {
      return NextResponse.json(
        { error: "Invalid string values provided" },
        { status: 400 },
      );
    }

    const settingsToUpsert = [
      ...Object.entries({
        company_name: [companyName],
        company_logo: [companyLogo],
        timezone: [timezone],
        date_format: [dateFormat],
        currency: [currency],
        default_language: [defaultLanguage],
      } as Record<string, [string | undefined]>)
        // Absent or empty means unchanged: an empty string never resets a
        // stored value to its default.
        .filter(([, [value]]) => value !== undefined && value !== "")
        .map(([key, [value]]) => ({
          key,
          value: value as string,
          type: "string",
          category: "general",
        })),
      ...Object.entries({
        demo_mode: enableDemoMode,
        require_strong_passwords: requireStrongPasswords,
        allow_self_registration: allowSelfRegistration,
        maintenance_mode: maintenanceMode,
      } as Record<string, boolean | undefined>)
        .filter(([, value]) => value !== undefined)
        .map(([key, value]) => ({
          key,
          value: String(value),
          type: "boolean",
          category: "general",
        })),
    ];

    if (settingsToUpsert.length === 0) {
      return NextResponse.json({ success: true });
    }

    // Use transaction for atomicity and Promise.all for performance
    await prisma.$transaction(
      settingsToUpsert.map((setting) =>
        prisma.system_settings.upsert({
          where: { settingKey: setting.key },
          update: {
            settingValue: setting.value,
            updatedAt: new Date(),
          },
          create: {
            settingKey: setting.key,
            settingValue: setting.value,
            settingType: setting.type,
            category: setting.category,
            isEncrypted: false,
            updatedAt: new Date(),
          },
        }),
      ),
    );

    await auditSettingsChange(
      user.id ?? null,
      "general",
      settingsToUpsert.map((setting) => setting.key),
    );

    return NextResponse.json({ success: true });
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    logger.error("POST /api/admin/settings/general error", { error });
    return NextResponse.json(
      { error: "Failed to save general settings" },
      { status: 500 },
    );
  }
}

export const dynamic = "force-dynamic";
