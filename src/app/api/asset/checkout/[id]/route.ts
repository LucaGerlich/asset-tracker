import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import {
  requirePermission,
  requireNotDemoMode,
  requireWritableOrg,
} from "@/lib/api-auth";
import { apiErrorResponse } from "@/lib/errors";
import { createAuditLog, AUDIT_ACTIONS, AUDIT_ENTITIES } from "@/lib/audit-log";
import { triggerWebhook } from "@/lib/webhooks";
import { notifyIntegrations } from "@/lib/integrations/slack-teams";
import { logger, logCatchError } from "@/lib/logger";
import { ACTIVE_CHECKOUT_STATUSES } from "@/lib/asset-checkout";
import { checkInAsset } from "@/lib/asset-assignment";
import { invalidateCacheByPrefix } from "@/lib/cache";
import { notifyAssetHandOver } from "@/lib/notifications";
import { notifyEvent } from "@/lib/email";
import { getOrganizationContext } from "@/lib/organization-context";

// GET /api/asset/checkout/[id]
export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    await requirePermission("asset:assign");

    const { id } = await params;
    const orgCtx = await getOrganizationContext();
    const orgId = orgCtx?.organization?.id;

    const checkout = await prisma.assetCheckout.findUnique({
      where: { id },
      include: {
        asset: { select: { organizationId: true } },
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
    });

    if (!checkout) {
      return NextResponse.json(
        { error: "Checkout not found" },
        { status: 404 },
      );
    }

    // Verify the associated asset belongs to the user's organization
    if ((checkout.asset?.organizationId ?? null) !== (orgId ?? null)) {
      return NextResponse.json(
        { error: "Checkout not found" },
        { status: 404 },
      );
    }

    return NextResponse.json(checkout, { status: 200 });
  } catch (error: unknown) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    const message = error instanceof Error ? error.message : "Unknown error";
    logger.error("GET /api/asset/checkout/[id] error", { error: message });
    return NextResponse.json(
      { error: "Failed to fetch checkout" },
      { status: 500 },
    );
  }
}

// PUT /api/asset/checkout/[id] — Check-in (return asset)
export async function PUT(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;
    const user = await requirePermission("asset:assign");
    await requireWritableOrg(user);

    const { id } = await params;
    const orgCtx = await getOrganizationContext();
    const orgId = orgCtx?.organization?.id;

    const existing = await prisma.assetCheckout.findUnique({
      where: { id },
      include: {
        asset: {
          select: {
            assetid: true,
            assetname: true,
            assettag: true,
            organizationId: true,
          },
        },
      },
    });

    if (!existing) {
      return NextResponse.json(
        { error: "Checkout not found" },
        { status: 404 },
      );
    }

    // Verify the associated asset belongs to the user's organization
    if ((existing.asset?.organizationId ?? null) !== (orgId ?? null)) {
      return NextResponse.json(
        { error: "Checkout not found" },
        { status: 404 },
      );
    }

    if (!ACTIVE_CHECKOUT_STATUSES.includes(existing.status)) {
      return NextResponse.json(
        { error: "Asset has already been checked in" },
        { status: 409 },
      );
    }

    // Compare-and-set: a concurrent check-in that already flipped the status
    // matches no row (P2025), so returnDate is not overwritten and the
    // check-in webhook does not fire a second time. The assignment and the
    // asset status change in the same transaction.
    const outcome = await prisma.$transaction((tx) =>
      checkInAsset(tx, {
        assetId: existing.assetId,
        organizationId: existing.asset?.organizationId ?? null,
        checkoutId: id,
      }),
    );
    if (outcome.ok === false) {
      return NextResponse.json({ error: outcome.message }, { status: 404 });
    }
    const updated = outcome.checkout;

    await invalidateCacheByPrefix("assets_all").catch(() => {});
    await invalidateCacheByPrefix("user_assets_all").catch(() => {});

    createAuditLog({
      userId: user.id as string,
      action: AUDIT_ACTIONS.UPDATE,
      entity: AUDIT_ENTITIES.ASSET,
      entityId: existing.assetId,
      details: {
        checkoutId: id,
        checkedOutToType: existing.checkedOutToType,
        action: "check_in",
        ...(existing.checkedOutToType === "user"
          ? { userId: existing.checkedOutTo }
          : {}),
      },
    }).catch(logCatchError("Audit log failed"));

    triggerWebhook(
      "asset.checked_in",
      {
        assetId: existing.assetId,
        assetName: existing.asset?.assetname,
        checkoutId: id,
        checkedOutToType: existing.checkedOutToType,
      },
      existing.asset?.organizationId,
    ).catch(() => {});

    // Slack/Teams notification
    notifyIntegrations("asset.checked_in", {
      assetName: existing.asset?.assetname,
      assetTag: existing.asset?.assettag,
      checkedOutToType: existing.checkedOutToType,
    }).catch(logCatchError("Integration notification failed"));

    if (existing.checkedOutToType === "user" && existing.checkedOutTo) {
      const holderId = existing.checkedOutTo;
      await notifyEvent("asset check-in", () =>
        notifyAssetHandOver({
          kind: "unassigned",
          assetId: existing.assetId,
          userId: holderId,
          actorId: user.id as string,
          organizationId: existing.asset?.organizationId ?? null,
        }),
      );
    }

    return NextResponse.json(updated, { status: 200 });
  } catch (error: unknown) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "P2025"
    ) {
      return NextResponse.json(
        { error: "Asset has already been checked in" },
        { status: 409 },
      );
    }
    const message = error instanceof Error ? error.message : "Unknown error";
    logger.error("PUT /api/asset/checkout/[id] error", { error: message });
    return NextResponse.json(
      { error: "Failed to check in asset" },
      { status: 500 },
    );
  }
}

export const dynamic = "force-dynamic";
