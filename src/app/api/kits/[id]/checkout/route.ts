import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import {
  requirePermission,
  requireNotDemoMode,
  requireWritableOrg,
} from "@/lib/api-auth";
import { apiErrorResponse } from "@/lib/errors";
import { invalidateCacheByPrefix } from "@/lib/cache";
import { createAuditLog, AUDIT_ACTIONS, AUDIT_ENTITIES } from "@/lib/audit-log";
import { triggerWebhook } from "@/lib/webhooks";
import { notifyIntegrations } from "@/lib/integrations/slack-teams";
import { checkRecipient } from "@/lib/item-recipient";
import { REFUSAL_MESSAGES, refusalStatus } from "@/lib/asset-assignment";
import { isRequestRefusal, refuse } from "@/lib/request-items";
import { logger, logCatchError } from "@/lib/logger";
import { assignLicenceSeat } from "@/lib/licence-seats";
import { ACTIVE_CHECKOUT_STATUSES } from "@/lib/asset-checkout";

interface RouteParams {
  params: Promise<{ id: string }>;
}

// POST /api/kits/[id]/checkout — Checkout kit to a user
export async function POST(req: NextRequest, { params }: RouteParams) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;
    const authUser = await requirePermission("kit:checkout");
    await requireWritableOrg(authUser);
    const orgId = authUser.organizationId ?? null;
    const { id } = await params;

    const body = await req.json();
    const { userId, notes } = body;

    if (!userId) {
      return NextResponse.json(
        { error: "userId is required" },
        { status: 400 },
      );
    }

    // Verify kit exists, belongs to the caller's org, and is active
    const kit = await prisma.kit.findFirst({
      where: { id, organizationId: orgId },
      include: { items: true },
    });

    if (!kit) {
      return NextResponse.json({ error: "Kit not found" }, { status: 404 });
    }

    if (!kit.isActive) {
      return NextResponse.json({ error: "Kit is inactive" }, { status: 400 });
    }

    // Verify target user exists and belongs to the caller's org
    const targetUser = await prisma.user.findFirst({
      where: { userid: userId, organizationId: orgId },
    });

    if (!targetUser) {
      return NextResponse.json(
        { error: "Target user not found" },
        { status: 404 },
      );
    }

    const results: {
      entityType: string;
      entityId: string;
      status: string;
      detail?: string;
    }[] = [];

    // Serializable isolation stops two concurrent kit checkouts from picking
    // the same asset or seat; PostgreSQL aborts one of them (P2034), which is
    // surfaced as 409 below.
    await prisma.$transaction(
      async (tx) => {
        const refusal = await checkRecipient(tx, userId, orgId);
        if (refusal) {
          throw refuse(refusalStatus(refusal), REFUSAL_MESSAGES[refusal]);
        }

        for (const item of kit.items) {
          if (item.entityType === "asset_category") {
            // Find an available asset in this category
            const asset = await tx.asset.findFirst({
              where: {
                assetcategorytypeid: item.entityId,
                organizationId: orgId,
                checkouts: {
                  none: { status: { in: ACTIVE_CHECKOUT_STATUSES } },
                },
              },
            });

            if (asset) {
              await tx.assetCheckout.create({
                data: {
                  assetId: asset.assetid,
                  checkedOutToType: "user",
                  checkedOutTo: userId,
                  checkedOutBy: authUser.id,
                  notes: notes || `Kit checkout: ${kit.name}`,
                  status: "checked_out",
                },
              });
              results.push({
                entityType: item.entityType,
                entityId: asset.assetid,
                status: "checked_out",
                detail: asset.assetname,
              });
            } else {
              results.push({
                entityType: item.entityType,
                entityId: item.entityId,
                status: "unavailable",
                detail: "No available asset in category",
              });
            }
          } else if (item.entityType === "accessory") {
            // Verify the accessory belongs to the org before assigning.
            const accessory = await tx.accessories.findFirst({
              where: { accessorieid: item.entityId, organizationId: orgId },
              select: { accessorieid: true },
            });
            if (!accessory) {
              results.push({
                entityType: item.entityType,
                entityId: item.entityId,
                status: "unavailable",
                detail: "Accessory not found",
              });
              continue;
            }
            // Idempotent assign — don't create a duplicate row.
            const existing = await tx.userAccessoires.findFirst({
              where: { userid: userId, accessorieid: item.entityId },
              select: { useraccessoiresid: true },
            });
            if (!existing) {
              await tx.userAccessoires.create({
                data: {
                  userid: userId,
                  accessorieid: item.entityId,
                  creation_date: new Date(),
                },
              });
            }
            results.push({
              entityType: item.entityType,
              entityId: item.entityId,
              status: existing ? "already_assigned" : "assigned",
            });
          } else if (item.entityType === "licence") {
            // Assign a licence seat
            const licence = await tx.licence.findFirst({
              where: { licenceid: item.entityId, organizationId: orgId },
              include: {
                seatAssignments: {
                  where: { unassignedAt: null },
                  select: { userId: true, seatNumber: true },
                },
              },
            });

            if (!licence) {
              results.push({
                entityType: item.entityType,
                entityId: item.entityId,
                status: "unavailable",
                detail: "Licence not found",
              });
            } else if (
              licence.seatAssignments.some((seat) => seat.userId === userId)
            ) {
              // The (licenceId, userId) pair is unique: re-inserting would abort
              // the whole kit checkout, so report the existing seat instead.
              results.push({
                entityType: item.entityType,
                entityId: licence.licenceid,
                status: "already_assigned",
              });
            } else if (licence.seatAssignments.length < licence.seatCount) {
              const seat = await assignLicenceSeat(tx, {
                licenceId: licence.licenceid,
                userId,
                assignedBy: authUser.id,
              });
              results.push({
                entityType: item.entityType,
                entityId: licence.licenceid,
                status: "assigned",
                detail: `Seat ${seat.seatNumber}`,
              });
            } else {
              results.push({
                entityType: item.entityType,
                entityId: item.entityId,
                status: "unavailable",
                detail: "No available licence seats",
              });
            }
          } else if (item.entityType === "component") {
            // Checkout component quantity — needs an asset target, skip for kit checkout to user
            results.push({
              entityType: item.entityType,
              entityId: item.entityId,
              status: "skipped",
              detail: "Components require asset target",
            });
          }
        }
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );

    await invalidateCacheByPrefix("user_accessoires_all").catch(() => {});

    await createAuditLog({
      userId: authUser.id,
      action: AUDIT_ACTIONS.CREATE,
      entity: AUDIT_ENTITIES.KIT,
      entityId: id,
      details: {
        type: "kit_checkout",
        kitName: kit.name,
        targetUser: `${targetUser.firstname} ${targetUser.lastname}`,
        results,
      },
    });

    // Webhooks + integrations
    triggerWebhook(
      "kit.checked_out",
      {
        kitId: id,
        kitName: kit.name,
        userId,
        userName: `${targetUser.firstname} ${targetUser.lastname}`,
        results,
      },
      orgId,
    ).catch(() => {});
    notifyIntegrations("kit.checked_out", {
      kitName: kit.name,
      userName: `${targetUser.firstname} ${targetUser.lastname}`,
    }).catch(logCatchError("Integration notification failed"));

    return NextResponse.json({ kitId: id, results }, { status: 201 });
  } catch (e: any) {
    const denied = apiErrorResponse(e);
    if (denied) return denied;
    if (isRequestRefusal(e)) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    if (
      e instanceof Prisma.PrismaClientKnownRequestError &&
      (e.code === "P2002" || e.code === "P2034")
    ) {
      return NextResponse.json(
        { error: "Kit checkout conflict, please retry" },
        { status: 409 },
      );
    }
    logger.error("POST /api/kits/[id]/checkout error", { error: e });
    return NextResponse.json(
      { error: "Failed to checkout kit" },
      { status: 500 },
    );
  }
}

export const dynamic = "force-dynamic";
