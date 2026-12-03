import { NextResponse } from "next/server";
import { z } from "zod";
import prisma from "@/lib/prisma";
import {
  requireApiAdmin,
  requireNotDemoMode,
  requireWritableOrg,
} from "@/lib/api-auth";
import { apiErrorResponse } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { auditSettingsChange } from "@/lib/audit-events";

const MAX_MINUTES = 1440;

const autoLogoutSchema = z.object({
  autoLogoutMinutes: z.number().int().min(0).max(MAX_MINUTES),
});

const noOrganization = () =>
  NextResponse.json({ error: "Organization not found" }, { status: 404 });

export async function GET() {
  try {
    const user = await requireApiAdmin();
    if (!user.organizationId) return noOrganization();

    const organization = await prisma.organization.findUnique({
      where: { id: user.organizationId },
      select: { autoLogoutMinutes: true },
    });
    if (!organization) return noOrganization();

    return NextResponse.json({
      autoLogoutMinutes: organization.autoLogoutMinutes ?? 0,
    });
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    logger.error("GET /api/admin/settings/auto-logout error", { error });
    return NextResponse.json(
      { error: "Failed to load the idle logout setting" },
      { status: 500 },
    );
  }
}

export async function PUT(req: Request) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;

    const user = await requireApiAdmin();
    await requireWritableOrg(user);
    if (!user.organizationId) return noOrganization();

    const parsed = autoLogoutSchema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: `Auto logout must be a whole number of minutes from 0 to ${MAX_MINUTES}`,
        },
        { status: 400 },
      );
    }

    // 0 and "not set" mean the same thing: off.
    const minutes = parsed.data.autoLogoutMinutes || null;
    await prisma.organization.update({
      where: { id: user.organizationId },
      data: { autoLogoutMinutes: minutes },
      select: { id: true },
    });

    await auditSettingsChange(user.id ?? null, "auto_logout", [
      "autoLogoutMinutes",
    ]);

    return NextResponse.json({ autoLogoutMinutes: minutes ?? 0 });
  } catch (error) {
    if (error instanceof SyntaxError) {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    logger.error("PUT /api/admin/settings/auto-logout error", { error });
    return NextResponse.json(
      { error: "Failed to save the idle logout setting" },
      { status: 500 },
    );
  }
}

export const dynamic = "force-dynamic";
