import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import {
  requireApiAuth,
  requireNotDemoMode,
  requireWritableOrg,
} from "@/lib/api-auth";
import { apiErrorResponse } from "@/lib/errors";
import {
  getOrganizationContext,
  scopeToOrganization,
} from "@/lib/organization-context";
import { logger } from "@/lib/logger";
import {
  holdsItem,
  invalidateItemCaches,
  isRequestRefusal,
  lockRequestedItem,
  refuse,
  takeBackItem,
} from "@/lib/request-items";

/**
 * POST /api/requests/self-return
 * Allows a non-admin user to return an asset that is assigned to them
 * even if no ItemRequest exists (e.g. admin-assigned assets).
 * Closes the caller's own open request (no second row) and checks the item in;
 * an item handed out without a request gets one "returned" row as the record.
 */
export async function POST(req: NextRequest) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;

    const user = await requireApiAuth();
    await requireWritableOrg(user);
    const { entityType, entityId, notes } = await req.json();

    if (!entityType || !entityId) {
      return NextResponse.json(
        { error: "entityType and entityId required" },
        { status: 400 },
      );
    }

    if (!user.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const orgCtx = await getOrganizationContext();
    const orgId = orgCtx?.organization?.id;

    // Verify the item belongs to the caller's organization and is held by them
    const OWNED_BY_ORG = {
      asset: () =>
        prisma.asset.findFirst({
          where: scopeToOrganization({ assetid: entityId }, orgId),
        }),
      accessory: () =>
        prisma.accessories.findFirst({
          where: scopeToOrganization({ accessorieid: entityId }, orgId),
        }),
      licence: () =>
        prisma.licence.findFirst({
          where: scopeToOrganization({ licenceid: entityId }, orgId),
        }),
    };
    if (!Object.hasOwn(OWNED_BY_ORG, entityType)) {
      return NextResponse.json(
        { error: "Invalid entity type for self-return" },
        { status: 400 },
      );
    }
    const item = await OWNED_BY_ORG[entityType as keyof typeof OWNED_BY_ORG]();

    if (!item || !(await holdsItem(prisma, entityType, entityId, user.id))) {
      return NextResponse.json(
        { error: "This item is not assigned to you" },
        { status: 403 },
      );
    }

    // Close the caller's own open request (or log the return when the item
    // was handed out without one) and take the item back, in one transaction.
    const now = new Date();
    const organizationId = orgId ?? null;
    const userId = user.id;
    const result = await prisma.$transaction(async (tx) => {
      await lockRequestedItem(tx, entityType, entityId, organizationId);

      // The check above ran before the lock: the item may have moved on.
      if (!(await holdsItem(tx, entityType, entityId, userId))) {
        throw refuse(409, "This item is no longer assigned to you");
      }

      const active = await tx.itemRequest.findFirst({
        where: {
          entityType,
          entityId,
          userId,
          status: { in: ["approved", "return_pending"] },
        },
      });

      let request;
      if (active) {
        const closed = await tx.itemRequest.updateMany({
          where: { id: active.id, status: active.status },
          data: {
            status: "returned",
            returnedAt: now,
            updatedAt: now,
            ...(notes ? { notes } : {}),
          },
        });
        if (closed.count !== 1) {
          throw refuse(
            409,
            "This request was modified by another user. Please refresh and try again.",
          );
        }
        request = { ...active, status: "returned", returnedAt: now };
      } else {
        request = await tx.itemRequest.create({
          data: {
            entityType,
            entityId,
            userId,
            status: "returned",
            notes: notes || null,
            quantity: 1,
            returnedAt: now,
            updatedAt: now,
          },
        });
      }

      await takeBackItem(tx, { entityType, entityId, userId, organizationId });
      return request;
    });

    await invalidateItemCaches(entityType);

    return NextResponse.json(result, { status: 200 });
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    if (isRequestRefusal(error)) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status },
      );
    }
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      return NextResponse.json(
        { error: "This item already has an open request" },
        { status: 409 },
      );
    }
    logger.error("POST /api/requests/self-return error", { error });
    return NextResponse.json(
      { error: "Failed to process return" },
      { status: 500 },
    );
  }
}
