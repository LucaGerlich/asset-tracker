import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import {
  requireApiAdmin,
  requireNotDemoMode,
  requirePermission,
  requireWritableOrg,
} from "@/lib/api-auth";
import { apiErrorResponse } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { validateBody, createLabelTemplateSchema } from "@/lib/validation";

// Reading the templates is part of printing a label; managing them is admin-only.
export async function GET() {
  try {
    const user = await requirePermission("asset:edit");
    // A caller without an organization owns no templates.
    if (!user.organizationId) {
      return NextResponse.json([], { status: 200 });
    }

    const templates = await prisma.label_templates.findMany({
      where: { organizationId: user.organizationId },
      orderBy: { name: "asc" },
    });

    return NextResponse.json(templates, { status: 200 });
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    logger.error("GET /api/admin/labels error", { error });
    return NextResponse.json(
      { error: "Failed to fetch label templates" },
      { status: 500 },
    );
  }
}

// POST /api/admin/labels
export async function POST(req: Request) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;

    const user = await requireApiAdmin();
    await requireWritableOrg(user);
    const orgId = user.organizationId;
    if (!orgId) {
      return NextResponse.json(
        { error: "An organization is required" },
        { status: 400 },
      );
    }
    const data = validateBody(createLabelTemplateSchema, await req.json());
    if (data instanceof NextResponse) return data;
    const {
      name,
      width,
      height,
      layout,
      includeQR,
      includeLogo,
      fields,
      isDefault,
    } = data;

    if (!name) {
      return NextResponse.json({ error: "name is required" }, { status: 400 });
    }

    // If setting as default, unset others
    if (isDefault) {
      await prisma.label_templates.updateMany({
        where: { isDefault: true, organizationId: orgId },
        data: { isDefault: false, updatedAt: new Date() },
      });
    }

    const template = await prisma.label_templates.create({
      data: {
        name,
        width: width || 3,
        height: height || 2,
        layout: layout || "standard",
        includeQR: includeQR ?? true,
        includeLogo: includeLogo ?? false,
        fields:
          typeof fields === "string" ? fields : JSON.stringify(fields || []),
        isDefault: isDefault || false,
        organizationId: orgId,
        updatedAt: new Date(),
      },
    });

    return NextResponse.json(template, { status: 201 });
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    logger.error("POST /api/admin/labels error", { error });
    return NextResponse.json(
      { error: "Failed to create label template" },
      { status: 500 },
    );
  }
}
