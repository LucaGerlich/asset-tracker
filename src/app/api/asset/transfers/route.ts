import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import {
  requireApiAdmin,
  requireNotDemoMode,
  requireWritableOrg,
} from "@/lib/api-auth";
import { apiErrorResponse } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { invalidateCacheByPrefix } from "@/lib/cache";
import { createAuditLog, AUDIT_ACTIONS, AUDIT_ENTITIES } from "@/lib/audit-log";
import {
  checkInAsset,
  checkOutAsset,
  refusalStatus,
  type CheckoutTarget,
} from "@/lib/asset-assignment";
import { ACTIVE_CHECKOUT_STATUSES } from "@/lib/asset-checkout";
import { lockItem } from "@/lib/item-lock";
import { isRequestRefusal, refuse } from "@/lib/request-items";
import { validateBody, createTransferSchema } from "@/lib/validation";

// Optional query: ?assetId=<uuid> to filter by asset
export async function GET(req: Request) {
  try {
    const user = await requireApiAdmin();

    const url = new URL(req.url);
    const assetId = url.searchParams.get("assetId");

    // AssetTransfer has no organizationId column; scope via the asset relation.
    const transfers = await prisma.assetTransfer.findMany({
      where: {
        asset: { organizationId: user.organizationId ?? null },
        ...(assetId ? { assetId } : {}),
      },
      orderBy: { transferredAt: "desc" },
    });

    return NextResponse.json(transfers, { status: 200 });
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    logger.error("GET /api/asset/transfers error", { error });
    return NextResponse.json(
      { error: "Failed to fetch transfers" },
      { status: 500 },
    );
  }
}

// POST /api/asset/transfers
// Body: { assetId, transferType: "user", toUserId, reason? }
//    or { assetId, transferType: "location", toLocationId, reason? }
export async function POST(req: Request) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;
    const user = await requireApiAdmin();
    await requireWritableOrg(user);

    const transferredBy = user.id!;
    const validated = validateBody(createTransferSchema, await req.json());
    if (validated instanceof NextResponse) return validated;
    const { assetId, reason } = validated;

    const orgId = user.organizationId ?? null;

    // The source asset must belong to the admin's organization.
    const asset = await prisma.asset.findFirst({
      where: { assetid: assetId, organizationId: orgId },
    });

    if (!asset) {
      return NextResponse.json({ error: "Asset not found" }, { status: 404 });
    }

    let target: CheckoutTarget;
    let targetName: string;
    if (validated.transferType === "user") {
      const found = await prisma.user.findFirst({
        where: { userid: validated.toUserId, organizationId: orgId },
        select: { firstname: true, lastname: true },
      });
      if (!found) {
        return NextResponse.json(
          { error: "Target user not found" },
          { status: 404 },
        );
      }
      target = { type: "user", userId: validated.toUserId };
      targetName = `${found.firstname} ${found.lastname}`;
    } else {
      const found = await prisma.location.findFirst({
        where: { locationid: validated.toLocationId, organizationId: orgId },
        select: { locationname: true },
      });
      if (!found) {
        return NextResponse.json(
          { error: "Target location not found" },
          { status: 404 },
        );
      }
      target = { type: "location", locationId: validated.toLocationId };
      targetName = found.locationname ?? "Unnamed location";
    }

    // A transfer is a check-in followed by a check-out, so it closes the old
    // check-out record and obeys the same rules as any other hand-out.
    const transfer = await prisma.$transaction(async (tx) => {
      if (!(await lockItem(tx, "asset", assetId, orgId))) {
        throw refuse(404, "Asset not found");
      }
      const holder = await tx.userAssets.findFirst({
        where: { assetid: assetId },
        select: { userid: true },
      });
      // Checking in and out again for the same holder would only close what
      // belongs to the running hand-over, such as an approved request.
      if (target.type === "user" && holder?.userid === target.userId) {
        throw refuse(409, "The asset is already held by this person");
      }
      if (target.type === "location") {
        const open = await tx.assetCheckout.findFirst({
          where: { assetId, status: { in: ACTIVE_CHECKOUT_STATUSES } },
          select: { checkedOutToLocationId: true },
        });
        if (open?.checkedOutToLocationId === target.locationId) {
          throw refuse(
            409,
            "The asset is already checked out to this location",
          );
        }
      }

      const released = await checkInAsset(tx, {
        assetId,
        organizationId: orgId,
      });
      if (released.ok === false) throw refuse(404, released.message);
      const handedOut = await checkOutAsset(tx, {
        assetId,
        organizationId: orgId,
        actorId: transferredBy,
        target,
      });
      // Thrown, not returned: the check-in above must be rolled back too.
      if (handedOut.ok === false) {
        throw refuse(refusalStatus(handedOut.reason), handedOut.message);
      }

      if (target.type === "location") {
        await tx.asset.update({
          where: { assetid: assetId, organizationId: orgId },
          data: { locationid: target.locationId, change_date: new Date() },
        });
      }

      return tx.assetTransfer.create({
        data: {
          assetId,
          transferType: target.type,
          ...(target.type === "user"
            ? { fromUserId: holder?.userid ?? null, toUserId: target.userId }
            : {
                fromLocationId: asset.locationid ?? null,
                toLocationId:
                  target.type === "location" ? target.locationId : null,
              }),
          reason: reason ?? null,
          transferredBy,
        },
      });
    });

    await invalidateCacheByPrefix("assets_all").catch(() => {});
    await invalidateCacheByPrefix("user_assets_all").catch(() => {});
    await invalidateCacheByPrefix("asset_status_distribution").catch(() => {});
    await createAuditLog({
      userId: transferredBy,
      action: AUDIT_ACTIONS.UPDATE,
      entity: AUDIT_ENTITIES.ASSET,
      entityId: assetId,
      details: {
        transferType: transfer.transferType,
        transferredTo: targetName,
        ...(target.type === "user"
          ? { userId: target.userId, user: targetName }
          : {}),
        ...(transfer.fromUserId ? { fromUserId: transfer.fromUserId } : {}),
      },
    });

    return NextResponse.json(transfer, { status: 201 });
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    if (isRequestRefusal(error)) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status },
      );
    }
    logger.error("POST /api/asset/transfers error", { error });
    return NextResponse.json(
      { error: "Failed to create transfer" },
      { status: 500 },
    );
  }
}

export const dynamic = "force-dynamic";
