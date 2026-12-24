import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { encrypt } from "@/lib/encryption";
import {
  requireNotDemoMode,
  requireSuperAdmin,
  requireWritableOrg,
} from "@/lib/api-auth";
import { apiErrorResponse } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { auditSettingsChange } from "@/lib/audit-events";
import { validateBody, emailSettingsSchema } from "@/lib/validation";

export async function POST(req: Request) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;

    const user = await requireSuperAdmin();
    await requireWritableOrg(user);

    const data = validateBody(emailSettingsSchema, await req.json());
    if (data instanceof NextResponse) return data;
    const {
      provider,
      apiKey,
      fromEmail,
      fromName,
      domain,
      region,
      accessKeyId,
      secretAccessKey,
    } = data;

    // Upsert email settings
    const settingsToUpsert = [
      {
        key: "email_provider",
        value: provider,
        type: "string",
        category: "email",
      },
      {
        key: "email_from",
        value: fromEmail,
        type: "string",
        category: "email",
      },
      {
        key: "email_from_name",
        value: fromName || "Asset Tracker",
        type: "string",
        category: "email",
      },
    ];

    if (apiKey) {
      settingsToUpsert.push({
        key: "email_api_key",
        value: apiKey,
        type: "string",
        category: "email",
      });
    }

    if (domain) {
      settingsToUpsert.push({
        key: "email_domain",
        value: domain,
        type: "string",
        category: "email",
      });
    }

    if (region) {
      settingsToUpsert.push({
        key: "email_region",
        value: region,
        type: "string",
        category: "email",
      });
    }

    if (accessKeyId) {
      settingsToUpsert.push({
        key: "email_access_key_id",
        value: accessKeyId,
        type: "string",
        category: "email",
      });
    }

    if (secretAccessKey) {
      settingsToUpsert.push({
        key: "email_secret_access_key",
        value: secretAccessKey,
        type: "string",
        category: "email",
      });
    }

    await prisma.$transaction(
      settingsToUpsert.map((setting) => {
        const isSensitive =
          setting.key.includes("api_key") || setting.key.includes("secret");
        // A sensitive setting is only listed when it has a value.
        const storedValue = isSensitive
          ? encrypt(setting.value as string)
          : setting.value;

        return prisma.system_settings.upsert({
          where: { settingKey: setting.key },
          update: {
            settingValue: storedValue,
            updatedAt: new Date(),
          },
          create: {
            settingKey: setting.key,
            settingValue: storedValue,
            settingType: setting.type,
            category: setting.category,
            isEncrypted: isSensitive,
            updatedAt: new Date(),
          },
        });
      }),
    );

    await auditSettingsChange(
      user.id ?? null,
      "email",
      settingsToUpsert.map((setting) => setting.key),
    );

    return NextResponse.json({ success: true });
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    logger.error("POST /api/admin/settings/email error", { error });
    return NextResponse.json(
      { error: "Failed to save email settings" },
      { status: 500 },
    );
  }
}

export const dynamic = "force-dynamic";
