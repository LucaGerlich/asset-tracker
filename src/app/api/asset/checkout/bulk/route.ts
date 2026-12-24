import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import {
  requireNotDemoMode,
  requirePermission,
  requireWritableOrg,
} from "@/lib/api-auth";
import { apiErrorResponse } from "@/lib/errors";
import {
  validateBody,
  bulkCheckoutSchema,
  invalidDateMessage,
} from "@/lib/validation";
import { createAuditLog, AUDIT_ACTIONS, AUDIT_ENTITIES } from "@/lib/audit-log";
import { triggerWebhook } from "@/lib/webhooks";
import { notifyIntegrations } from "@/lib/integrations/slack-teams";
import {
  getOrganizationContext,
  scopeToOrganization,
} from "@/lib/organization-context";
import { logger, logCatchError } from "@/lib/logger";
import { isCheckoutConflict } from "@/lib/asset-checkout";
import {
  checkOutAsset,
  toCheckoutTarget,
  type CheckOutRefusal,
} from "@/lib/asset-assignment";
import { invalidateCacheByPrefix } from "@/lib/cache";
import { notifyAssetHandOver } from "@/lib/notifications";
import { notifyEvent } from "@/lib/email";

// Each asset costs several queries; the default 5 s limit is too tight for 100.
const BULK_TRANSACTION_OPTIONS = { timeout: 20_000, maxWait: 10_000 };

// POST /api/asset/checkout/bulk
// Body: { assetIds, checkedOutToType, checkedOutTo?, checkedOutToLocationId?, checkedOutToAssetId?, expectedReturn?, notes? }
export async function POST(req: Request) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;
    const user = await requirePermission("asset:assign");
    await requireWritableOrg(user);
    const orgCtx = await getOrganizationContext();
    const orgId = orgCtx?.organization?.id;

    const body = await req.json();
    const dateError = invalidDateMessage(body);
    if (dateError) {
      return NextResponse.json({ error: dateError }, { status: 400 });
    }
    const data = validateBody(bulkCheckoutSchema, body);
    if (data instanceof NextResponse) return data;

    const {
      assetIds,
      checkedOutToType,
      checkedOutTo,
      checkedOutToLocationId,
      checkedOutToAssetId,
      expectedReturn,
      notes,
    } = data;

    let targetLabel = "";

    if (checkedOutToType === "user") {
      const targetUser = await prisma.user.findFirst({
        where: { userid: checkedOutTo!, organizationId: orgId ?? null },
      });
      if (!targetUser) {
        return NextResponse.json(
          { error: "Target user not found" },
          { status: 404 },
        );
      }
      targetLabel = `${targetUser.firstname} ${targetUser.lastname}`;
    } else if (checkedOutToType === "location") {
      const targetLocation = await prisma.location.findFirst({
        where: {
          locationid: checkedOutToLocationId!,
          organizationId: orgId ?? null,
        },
      });
      if (!targetLocation) {
        return NextResponse.json(
          { error: "Target location not found" },
          { status: 404 },
        );
      }
      targetLabel = targetLocation.locationname || "Unknown location";
    } else if (checkedOutToType === "asset") {
      const targetAsset = await prisma.asset.findFirst({
        where: { assetid: checkedOutToAssetId!, organizationId: orgId ?? null },
      });
      if (!targetAsset) {
        return NextResponse.json(
          { error: "Target asset not found" },
          { status: 404 },
        );
      }
      targetLabel = targetAsset.assetname || targetAsset.assettag;
    }

    const foundAssets = await prisma.asset.findMany({
      where: scopeToOrganization({ assetid: { in: assetIds } }, orgId),
    });

    const foundAssetIds = new Set(foundAssets.map((a) => a.assetid));
    const missingAssetIds = assetIds.filter(
      (id: string) => !foundAssetIds.has(id),
    );

    // Prevent checking out an asset to itself
    if (checkedOutToType === "asset") {
      const selfCheckouts = foundAssets.filter(
        (a) => a.assetid === checkedOutToAssetId,
      );
      if (selfCheckouts.length > 0) {
        return NextResponse.json(
          { error: "Cannot check out an asset to itself" },
          { status: 400 },
        );
      }
    }

    // Every asset goes through the same check-out as the single route. A
    // refusal is reported for that asset only and does not abort the batch.
    // Assets are processed in id order so concurrent batches lock rows in the
    // same order.
    const idempotentAssetIds = new Set<string>();
    const refused: {
      assetId: string;
      code: CheckOutRefusal;
      reason: string;
    }[] = [];
    const target = toCheckoutTarget({
      type: checkedOutToType,
      userId: checkedOutTo,
      locationId: checkedOutToLocationId,
      assetId: checkedOutToAssetId,
    });
    const ordered = [...foundAssets].sort((a, b) =>
      a.assetid.localeCompare(b.assetid),
    );
    const checkouts = await prisma.$transaction(async (tx) => {
      refused.length = 0;
      idempotentAssetIds.clear();
      const created = [];
      for (const asset of ordered) {
        const outcome = await checkOutAsset(tx, {
          assetId: asset.assetid,
          organizationId: orgId ?? null,
          actorId: user.id as string,
          target,
          expectedReturn: expectedReturn ? new Date(expectedReturn) : null,
          notes,
        });
        if (outcome.ok === false) {
          refused.push({
            assetId: asset.assetid,
            code: outcome.reason,
            reason: outcome.message,
          });
        } else {
          created.push(outcome.checkout);
          if (outcome.idempotent) idempotentAssetIds.add(asset.assetid);
        }
      }
      return created;
    }, BULK_TRANSACTION_OPTIONS);

    const failed = [
      ...missingAssetIds.map((id: string) => ({
        assetId: id,
        code: "not_found" as const,
        reason: "Asset not found",
      })),
      ...refused,
    ];

    if (checkouts.length === 0 && refused.length > 0) {
      const allOut = refused.every((r) => r.code === "already_assigned");
      return NextResponse.json(
        {
          error: allOut
            ? "All selected assets are already checked out"
            : "None of the selected assets could be checked out",
          failed,
        },
        { status: 409 },
      );
    }

    if (checkouts.length > 0) {
      // Status and holder of the checked-out assets changed; both lists are cached.
      await invalidateCacheByPrefix("assets_all").catch(() => {});
      await invalidateCacheByPrefix("user_assets_all").catch(() => {});
    }

    // A repeated check-out of an asset the user already holds changes nothing,
    // so it writes no audit entry and sends no webhook or notification.
    const fresh = checkouts.filter((c) => !idempotentAssetIds.has(c.assetId));
    if (fresh.length > 0) {
      // One entry per asset, so that each one's history has it.
      for (const { assetId } of fresh) {
        createAuditLog({
          userId: user.id as string,
          action: AUDIT_ACTIONS.CREATE,
          entity: AUDIT_ENTITIES.ASSET,
          entityId: assetId,
          details: {
            bulkCheckout: true,
            checkedOutToType,
            targetLabel,
            ...(checkedOutToType === "user"
              ? { userId: checkedOutTo, user: targetLabel }
              : {}),
          },
        }).catch(logCatchError("Audit log failed"));
      }

      triggerWebhook(
        "asset.bulk_checked_out",
        {
          count: fresh.length,
          checkedOutToType,
          targetLabel,
          assetIds: fresh.map((c) => c.assetId),
        },
        orgId,
      ).catch(() => {});

      // Slack/Teams notification
      notifyIntegrations("asset.bulk_checked_out", {
        count: fresh.length,
        targetLabel,
        checkedOutToType,
      }).catch(logCatchError("Integration notification failed"));

      if (checkedOutToType === "user" && checkedOutTo) {
        for (const checkout of fresh) {
          await notifyEvent("asset check-out", () =>
            notifyAssetHandOver({
              kind: "assigned",
              assetId: checkout.assetId,
              userId: checkedOutTo,
              actorId: user.id as string,
              organizationId: orgId ?? null,
            }),
          );
        }
      }
    }

    return NextResponse.json({ success: checkouts, failed }, { status: 201 });
  } catch (error: unknown) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    if (isCheckoutConflict(error)) {
      return NextResponse.json(
        { error: "Assets were checked out concurrently, please retry" },
        { status: 409 },
      );
    }
    const message = error instanceof Error ? error.message : "Unknown error";
    logger.error("POST /api/asset/checkout/bulk error", { error: message });
    return NextResponse.json(
      { error: "Failed to create bulk checkout" },
      { status: 500 },
    );
  }
}

export const dynamic = "force-dynamic";
