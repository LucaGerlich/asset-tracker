import { type NextRequest, NextResponse } from "next/server";
import prisma from "../../../../lib/prisma";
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
import { triggerWebhook } from "@/lib/webhooks";
import { invalidateCacheByPrefix } from "@/lib/cache";
import { createAuditLog, AUDIT_ACTIONS, AUDIT_ENTITIES } from "@/lib/audit-log";
import { logger } from "@/lib/logger";
import { lockItem } from "@/lib/item-lock";
import { isRequestRefusal, refuse } from "@/lib/request-items";
import { returnComponentsOfAsset } from "@/lib/component-stock";
import { validateBody, assetIdSchema } from "@/lib/validation";

export async function DELETE(req: NextRequest) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;
    const admin = await requirePermission("asset:delete");
    await requireWritableOrg(admin);
    const orgContext = await getOrganizationContext();
    const orgId = orgContext?.organization?.id;

    const data = validateBody(assetIdSchema, await req.json());
    if (data instanceof NextResponse) return data;

    // Verify asset belongs to user's organization before deleting
    const asset = await prisma.asset.findFirst({
      where: scopeToOrganization({ assetid: data.assetId }, orgId),
    });

    if (!asset) {
      return new Response(JSON.stringify({ error: "Asset not found" }), {
        status: 404,
      });
    }

    const assetId = asset.assetid;
    await prisma.$transaction(async (tx) => {
      // Holds off a check-out of this asset until it is gone.
      // Another delete may have taken it since it was read.
      if (!(await lockItem(tx, "asset", assetId, asset.organizationId))) {
        throw refuse(404, "Asset not found");
      }
      await returnComponentsOfAsset(tx, assetId);
      await tx.userAssets.deleteMany({ where: { assetid: assetId } });
      await tx.assetCheckout.deleteMany({ where: { assetId } });
      await tx.assetReservation.deleteMany({ where: { assetId } });
      await tx.itemRequest.deleteMany({
        where: { entityType: "asset", entityId: assetId },
      });
      await tx.custom_field_values.deleteMany({
        where: { entityId: assetId },
      });
      await tx.asset_attachments.deleteMany({ where: { assetId } });
      // Audit entries outlive the asset: give them its name and tag. Entries
      // of completed campaigns keep the ones they have.
      await tx.auditEntry.updateMany({
        where: {
          assetId,
          OR: [
            { assetName: null },
            { campaign: { status: { not: "completed" } } },
          ],
        },
        data: { assetName: asset.assetname, assetTag: asset.assettag },
      });
      await tx.asset.delete({
        where: scopeToOrganization({ assetid: assetId }, orgId),
      });
    });

    await createAuditLog({
      userId: admin.id ?? null,
      action: AUDIT_ACTIONS.DELETE,
      entity: AUDIT_ENTITIES.ASSET,
      entityId: assetId,
      details: { assetname: asset.assetname, assettag: asset.assettag },
    });

    triggerWebhook(
      "asset.deleted",
      { assetId, assetName: asset.assetname },
      orgId,
    ).catch(() => {});

    await invalidateCacheByPrefix("assets_all").catch(() => {});
    await invalidateCacheByPrefix("asset_count").catch(() => {});
    await invalidateCacheByPrefix("components_all").catch(() => {});
    await invalidateCacheByPrefix("asset_status_distribution").catch(() => {});

    return new Response(
      JSON.stringify({ message: "Asset deleted successfully" }),
      {
        status: 200,
      },
    );
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    if (isRequestRefusal(error)) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status },
      );
    }
    logger.error("Error deleting asset", { error });
    return new Response(JSON.stringify({ error: "Error deleting asset" }), {
      status: 500,
    });
  }
}
