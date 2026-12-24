import type { NextRequest } from "next/server";
import prisma from "../../../../lib/prisma";
import { Prisma } from "@prisma/client";
import {
  requirePermission,
  requireNotDemoMode,
  requireWritableOrg,
} from "@/lib/api-auth";
import {
  DUPLICATE_ASSET_MESSAGE,
  isUniqueViolation,
} from "@/lib/asset-duplicate";
import { apiErrorResponse } from "@/lib/errors";
import { customFieldsToSave, saveCustomFields } from "@/lib/custom-fields";
import {
  assetReferences,
  findForeignReference,
  foreignReferenceError,
} from "@/lib/org-references";
import { getOrganizationContext } from "@/lib/organization-context";
import { createAssetSchema, invalidDateMessage } from "@/lib/validation";
import { triggerWebhook } from "@/lib/webhooks";
import { notifyIntegrations } from "@/lib/integrations/slack-teams";
import { invalidateCacheByPrefix } from "@/lib/cache";
import { withCapacity } from "@/lib/tenant-limits";
import { logger, logCatchError } from "@/lib/logger";
import { createAuditLog, AUDIT_ACTIONS, AUDIT_ENTITIES } from "@/lib/audit-log";

const assetSchema = createAssetSchema.strict();

const normalizeDateInput = (value: unknown) => {
  if (value === null || value === undefined) return value;
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return `${trimmed}T00:00:00.000Z`;
  }
  return trimmed;
};

export async function POST(req: NextRequest) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;
    const user = await requirePermission("asset:create");
    await requireWritableOrg(user);

    const body = await req.json();
    const dateError = invalidDateMessage(body);
    if (dateError) {
      return new Response(JSON.stringify({ error: dateError }), {
        status: 400,
      });
    }

    const normalized = {
      ...body,
      // An empty field means no price, not 0.
      purchaseprice:
        body?.purchaseprice === "" ? undefined : body?.purchaseprice,
      purchasedate: normalizeDateInput(body?.purchasedate),
    };

    const validationResult = assetSchema.safeParse(normalized);
    if (!validationResult.success) {
      return new Response(
        JSON.stringify({
          error: "Validation failed",
          details: validationResult.error.issues,
        }),
        { status: 400 },
      );
    }

    const { assetname, assettag, serialnumber, ...rest } =
      validationResult.data;

    const orgContext = await getOrganizationContext();

    const foreign = await findForeignReference(
      orgContext?.organization?.id,
      assetReferences(rest),
    );
    if (foreign) {
      return new Response(JSON.stringify(foreignReferenceError(foreign)), {
        status: 400,
      });
    }

    const customFields = await customFieldsToSave(user, rest.customFields);

    // The limit is counted and the asset written under one organization lock.
    const created = await withCapacity(
      orgContext?.organization?.id ?? null,
      "assets",
      async (tx) => {
        const asset = await tx.asset.create({
          data: {
            assetname,
            assettag,
            serialnumber,
            modelid: rest.modelid ?? null,
            specs: rest.specs ?? null,
            notes: rest.notes ?? null,
            purchaseprice: rest.purchaseprice ?? null,
            purchasedate: rest.purchasedate
              ? new Date(rest.purchasedate)
              : null,
            mobile: typeof rest.mobile === "boolean" ? rest.mobile : null,
            requestable:
              typeof rest.requestable === "boolean" ? rest.requestable : null,
            assetcategorytypeid: rest.assetcategorytypeid ?? null,
            statustypeid: rest.statustypeid ?? null,
            supplierid: rest.supplierid ?? null,
            locationid: rest.locationid ?? null,
            manufacturerid: rest.manufacturerid ?? null,
            warrantyMonths: rest.warrantyMonths ?? null,
            warrantyExpires: rest.warrantyExpires
              ? new Date(rest.warrantyExpires)
              : null,
            creation_date: new Date(),
            organizationId: orgContext?.organization?.id || null,
          } as Prisma.assetUncheckedCreateInput,
        });
        await saveCustomFields(tx, {
          orgId: orgContext?.organization?.id,
          entityType: "asset",
          entityId: asset.assetid,
          values: customFields,
          requireAll: true,
        });
        return asset;
      },
    );

    createAuditLog({
      userId: orgContext?.userId ?? null,
      action: AUDIT_ACTIONS.CREATE,
      entity: AUDIT_ENTITIES.ASSET,
      entityId: created.assetid,
      details: { assetname: created.assetname, assettag: created.assettag },
    }).catch(logCatchError("Audit log failed"));
    triggerWebhook(
      "asset.created",
      {
        assetId: created.assetid,
        assetName: created.assetname,
        assetTag: created.assettag,
      },
      created.organizationId,
    ).catch(() => {});
    notifyIntegrations("asset.created", {
      assetName: created.assetname,
      assetTag: created.assettag,
    }).catch(logCatchError("Integration notification failed"));

    await invalidateCacheByPrefix("assets_all").catch(() => {});
    await invalidateCacheByPrefix("asset_count").catch(() => {});
    await invalidateCacheByPrefix("asset_status_distribution").catch(() => {});

    return new Response(JSON.stringify(created), { status: 201 });
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    if (isUniqueViolation(error)) {
      return new Response(JSON.stringify({ error: DUPLICATE_ASSET_MESSAGE }), {
        status: 409,
      });
    }
    logger.error("Error creating asset", { error });
    return new Response(JSON.stringify({ error: "Error creating asset" }), {
      status: 500,
    });
  }
}
