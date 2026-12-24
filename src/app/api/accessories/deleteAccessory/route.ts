import { type NextRequest, NextResponse } from "next/server";
import prisma from "../../../../lib/prisma";
import { logger } from "@/lib/logger";
import {
  requirePermission,
  requireNotDemoMode,
  requireWritableOrg,
} from "@/lib/api-auth";
import { apiErrorResponse } from "@/lib/errors";
import {
  getOrganizationContext,
  scopeToOrganization,
} from "@/lib/organization-context";
import { invalidateCacheByPrefix } from "@/lib/cache";
import { createAuditLog, AUDIT_ACTIONS, AUDIT_ENTITIES } from "@/lib/audit-log";
import { validateBody, accessoryIdSchema } from "@/lib/validation";

export async function DELETE(req: NextRequest) {
  const startTime = Date.now();

  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;
    const admin = await requirePermission("accessory:delete");
    await requireWritableOrg(admin);
    const orgCtx = await getOrganizationContext();
    const orgId = orgCtx?.organization?.id;
    const data = validateBody(accessoryIdSchema, await req.json());
    if (data instanceof NextResponse) return data;
    const { accessoryId } = data;

    // Verify accessory belongs to user's organization
    const accessory = await prisma.accessories.findFirst({
      where: scopeToOrganization({ accessorieid: accessoryId }, orgId),
      select: { accessorieid: true },
    });
    if (!accessory) {
      return new Response(JSON.stringify({ error: "Accessory not found" }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      });
    }

    const { accessorieid } = accessory;
    logger.info("Deleting accessory", {
      accessoryId,
      type: "accessory_delete",
    });

    await prisma.$transaction([
      prisma.userAccessoires.deleteMany({
        where: { accessorieid },
      }),
      prisma.accessories.delete({
        where: scopeToOrganization({ accessorieid }, orgId),
      }),
      prisma.custom_field_values.deleteMany({
        where: { entityId: accessorieid },
      }),
      prisma.itemRequest.deleteMany({
        where: { entityType: "accessory", entityId: accessorieid },
      }),
    ]);

    await createAuditLog({
      userId: admin.id ?? null,
      action: AUDIT_ACTIONS.DELETE,
      entity: AUDIT_ENTITIES.ACCESSORY,
      entityId: accessorieid,
    });

    await invalidateCacheByPrefix("accessories_all").catch(() => {});
    await invalidateCacheByPrefix("accessory_count").catch(() => {});
    await invalidateCacheByPrefix("accessory_status_distribution").catch(
      () => {},
    );

    const duration = Date.now() - startTime;
    logger.apiResponse(
      "DELETE",
      "/api/accessories/deleteAccessory",
      200,
      duration,
      {
        accessoryId,
      },
    );

    return new Response(
      JSON.stringify({ message: "Accessory deleted successfully" }),
      {
        status: 200,
        headers: { "Content-Type": "application/json" },
      },
    );
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    const duration = Date.now() - startTime;
    logger.apiError("DELETE", "/api/accessories/deleteAccessory", error, {
      duration,
    });

    return new Response(JSON.stringify({ error: "Error deleting accessory" }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
}
