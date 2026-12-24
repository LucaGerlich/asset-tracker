import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import {
  requireApiAuth,
  requirePermission,
  requireNotDemoMode,
  requireWritableOrg,
  requireEffectivePermission,
} from "@/lib/api-auth";
import { apiErrorResponse } from "@/lib/errors";
import {
  validateBody,
  assetCheckoutSchema,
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
  refusalStatus,
  toCheckoutTarget,
} from "@/lib/asset-assignment";
import { invalidateCacheByPrefix } from "@/lib/cache";
import { notifyAssetHandOver } from "@/lib/notifications";
import { notifyEvent } from "@/lib/email";

// GET /api/asset/checkout?assetId=<uuid>
export async function GET(req: Request) {
  try {
    const user = await requireApiAuth();
    await requireEffectivePermission(user, "asset:assign");

    const url = new URL(req.url);
    const assetId = url.searchParams.get("assetId");

    if (!assetId) {
      return NextResponse.json(
        { error: "assetId query parameter is required" },
        { status: 400 },
      );
    }

    const orgCtx = await getOrganizationContext();
    const orgId = orgCtx?.organization?.id;
    const asset = await prisma.asset.findFirst({
      where: scopeToOrganization({ assetid: assetId }, orgId),
    });
    if (!asset) {
      return NextResponse.json({ error: "Asset not found" }, { status: 404 });
    }

    const checkouts = await prisma.assetCheckout.findMany({
      where: { assetId },
      include: {
        checkedOutToUser: {
          select: { userid: true, firstname: true, lastname: true },
        },
        checkedOutByUser: {
          select: { userid: true, firstname: true, lastname: true },
        },
        checkedOutToLocation: {
          select: { locationid: true, locationname: true },
        },
        checkedOutToAsset: {
          select: { assetid: true, assetname: true, assettag: true },
        },
      },
      orderBy: { checkoutDate: "desc" },
    });

    return NextResponse.json(checkouts, { status: 200 });
  } catch (error: unknown) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    const message = error instanceof Error ? error.message : "Unknown error";
    logger.error("GET /api/asset/checkout error", { error: message });
    return NextResponse.json(
      { error: "Failed to fetch checkouts" },
      { status: 500 },
    );
  }
}

// POST /api/asset/checkout
// Body: { assetId, checkedOutToType?, checkedOutTo?, checkedOutToLocationId?, checkedOutToAssetId?, expectedReturn?, notes? }
export async function POST(req: Request) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;
    // Checkout requires the asset:assign permission (matches the bulk route).
    const user = await requirePermission("asset:assign");
    await requireWritableOrg(user);
    const orgCtx = await getOrganizationContext();
    const orgId = orgCtx?.organization?.id;

    const body = await req.json();
    const dateError = invalidDateMessage(body);
    if (dateError) {
      return NextResponse.json({ error: dateError }, { status: 400 });
    }
    const data = validateBody(assetCheckoutSchema, body);
    if (data instanceof NextResponse) return data;

    const {
      assetId,
      checkedOutToType,
      checkedOutTo,
      checkedOutToLocationId,
      checkedOutToAssetId,
      expectedReturn,
      notes,
    } = data;

    const asset = await prisma.asset.findFirst({
      where: scopeToOrganization({ assetid: assetId }, orgId),
    });

    if (!asset) {
      return NextResponse.json({ error: "Asset not found" }, { status: 404 });
    }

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
      if (checkedOutToAssetId === assetId) {
        return NextResponse.json(
          { error: "Cannot check out an asset to itself" },
          { status: 400 },
        );
      }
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

    // Lock, checks, checkout record, assignment and status change share one
    // transaction, so two concurrent checkouts cannot both succeed.
    const outcome = await prisma.$transaction((tx) =>
      checkOutAsset(tx, {
        assetId,
        organizationId: orgId ?? null,
        actorId: user.id as string,
        target: toCheckoutTarget({
          type: checkedOutToType,
          userId: checkedOutTo,
          locationId: checkedOutToLocationId,
          assetId: checkedOutToAssetId,
        }),
        expectedReturn: expectedReturn ? new Date(expectedReturn) : null,
        notes,
      }),
    );
    if (outcome.ok === false) {
      return NextResponse.json(
        { error: outcome.message },
        { status: refusalStatus(outcome.reason) },
      );
    }
    const checkout = outcome.checkout;

    // The asset's status and holder changed; both lists are cached.
    await invalidateCacheByPrefix("assets_all").catch(() => {});
    await invalidateCacheByPrefix("user_assets_all").catch(() => {});

    // A repeated check-out to the same user changes nothing: no second audit
    // entry, webhook or notification.
    if (!outcome.idempotent) {
      createAuditLog({
        userId: user.id as string,
        action: AUDIT_ACTIONS.CREATE,
        entity: AUDIT_ENTITIES.ASSET,
        entityId: assetId,
        details: {
          checkoutId: checkout.id,
          checkedOutToType,
          targetLabel,
          ...(checkedOutToType === "user"
            ? { userId: checkedOutTo, user: targetLabel }
            : {}),
        },
      }).catch(logCatchError("Audit log failed"));

      triggerWebhook(
        "asset.checked_out",
        {
          assetId,
          assetName: asset.assetname,
          checkoutId: checkout.id,
          checkedOutToType,
          targetLabel,
        },
        asset.organizationId,
      ).catch(() => {});

      // Slack/Teams notification
      notifyIntegrations("asset.checked_out", {
        assetName: asset.assetname,
        assetTag: asset.assettag,
        checkedOutToType,
        targetLabel,
      }).catch(logCatchError("Integration notification failed"));

      if (checkedOutToType === "user" && checkedOutTo) {
        await notifyEvent("asset check-out", () =>
          notifyAssetHandOver({
            kind: "assigned",
            assetId,
            userId: checkedOutTo,
            actorId: user.id as string,
            organizationId: orgId ?? null,
          }),
        );
      }
    }

    return NextResponse.json(checkout, { status: 201 });
  } catch (error: unknown) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    if (isCheckoutConflict(error)) {
      return NextResponse.json(
        { error: "Asset is already checked out" },
        { status: 409 },
      );
    }
    const message = error instanceof Error ? error.message : "Unknown error";
    logger.error("POST /api/asset/checkout error", { error: message });
    return NextResponse.json(
      { error: "Failed to create checkout" },
      { status: 500 },
    );
  }
}

export const dynamic = "force-dynamic";
