import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import {
  requirePermission,
  requireNotDemoMode,
  requireWritableOrg,
} from "@/lib/api-auth";
import { apiErrorResponse } from "@/lib/errors";
import {
  findForeignReference,
  foreignReferenceError,
} from "@/lib/org-references";
import { createAuditLog, AUDIT_ACTIONS, AUDIT_ENTITIES } from "@/lib/audit-log";
import { validateBody, consumableCheckoutSchema } from "@/lib/validation";
import { invalidateCacheByPrefix } from "@/lib/cache";
import { triggerWebhook } from "@/lib/webhooks";
import { notifyIntegrations } from "@/lib/integrations/slack-teams";
import {
  getOrganizationContext,
  scopeToOrganization,
} from "@/lib/organization-context";
import { checkRecipient } from "@/lib/item-recipient";
import { REFUSAL_MESSAGES, refusalStatus } from "@/lib/asset-assignment";
import { isRequestRefusal, refuse } from "@/lib/request-items";
import { logger, logCatchError } from "@/lib/logger";

// GET /api/consumable/checkout?consumableId=...
export async function GET(req: Request) {
  try {
    await requirePermission("consumable:view");
    const orgCtx = await getOrganizationContext();
    const orgId = orgCtx?.organization?.id;

    const { searchParams } = new URL(req.url);
    const consumableId = searchParams.get("consumableId");

    const baseWhere = consumableId ? { consumableId } : {};

    // Scope checkouts to consumables owned by the user's organization
    const orgConsumables = await prisma.consumable.findMany({
      where: scopeToOrganization({}, orgId),
      select: { consumableid: true },
    });
    const orgConsumableIds = new Set(orgConsumables.map((c) => c.consumableid));

    const checkouts = await prisma.consumable_checkouts.findMany({
      where: {
        ...baseWhere,
        consumableId: { in: Array.from(orgConsumableIds) },
      },
      orderBy: { checkedOutAt: "desc" },
      include: {
        user: {
          select: {
            userid: true,
            firstname: true,
            lastname: true,
          },
        },
      },
    });

    return NextResponse.json(checkouts, { status: 200 });
  } catch (e: any) {
    const denied = apiErrorResponse(e);
    if (denied) return denied;
    logger.error("GET /api/consumable/checkout error", { error: e });

    return NextResponse.json(
      { error: "Failed to fetch consumable checkouts" },
      { status: 500 },
    );
  }
}

// POST /api/consumable/checkout
export async function POST(req: Request) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;
    const authUser = await requirePermission("consumable:edit");
    await requireWritableOrg(authUser);

    const body = await req.json();
    const validated = validateBody(consumableCheckoutSchema, body);
    if (validated instanceof NextResponse) return validated;

    const { consumableId, userId, quantity, notes } = validated;
    const orgCtx = await getOrganizationContext();
    const orgId = orgCtx?.organization?.id;

    const foreign = await findForeignReference(orgId, { user: userId });
    if (foreign) {
      return NextResponse.json(foreignReferenceError(foreign), {
        status: 400,
      });
    }

    // Entire checkout flow in a single transaction: verify, check stock, decrement, create record
    const result = await prisma.$transaction(async (tx) => {
      // Re-read the consumable inside the transaction to get the latest quantity
      const consumable = await tx.consumable.findFirst({
        where: scopeToOrganization({ consumableid: consumableId }, orgId),
      });

      if (!consumable) {
        return {
          error: "not_found" as const,
          consumable: null,
          checkout: null,
        };
      }

      const refusal = await checkRecipient(tx, userId, orgId ?? null);
      if (refusal) {
        throw refuse(refusalStatus(refusal), REFUSAL_MESSAGES[refusal]);
      }

      if (consumable.quantity < quantity) {
        return {
          error: "insufficient_stock" as const,
          available: consumable.quantity,
          consumable,
          checkout: null,
        };
      }

      // Atomically decrement the consumable quantity. The stock guard lives in
      // the update itself: the read above can be stale under concurrency.
      const reserved = await tx.consumable.updateMany({
        where: { consumableid: consumableId, quantity: { gte: quantity } },
        data: {
          quantity: {
            decrement: quantity,
          },
        },
      });
      if (reserved.count !== 1) {
        return {
          error: "stock_conflict" as const,
          consumable,
          checkout: null,
        };
      }

      const created = await tx.consumable_checkouts.create({
        data: {
          consumableId,
          userId,
          quantity,
          notes: notes || null,
        },
        include: {
          user: {
            select: {
              userid: true,
              firstname: true,
              lastname: true,
            },
          },
        },
      });

      return { error: null, consumable, checkout: created };
    });

    if (result.error === "not_found") {
      return NextResponse.json(
        { error: "Consumable not found" },
        { status: 404 },
      );
    }

    if (result.error === "stock_conflict") {
      return NextResponse.json(
        { error: "Stock changed during checkout. Please retry." },
        { status: 409 },
      );
    }

    if (result.error === "insufficient_stock") {
      return NextResponse.json(
        {
          error: "Insufficient stock",
          available: result.available,
          requested: quantity,
        },
        { status: 400 },
      );
    }

    const { consumable, checkout } = result;

    // Side effects outside the transaction: audit log, webhooks, notifications
    await createAuditLog({
      userId: authUser.id,
      action: AUDIT_ACTIONS.CREATE,
      entity: AUDIT_ENTITIES.CONSUMABLE,
      entityId: checkout!.id,
      details: {
        type: "checkout",
        consumableId,
        userId,
        quantity,
        consumableName: consumable!.consumablename,
      },
    });

    // Check remaining stock after checkout and trigger low/critical stock webhooks
    const remainingStock = consumable!.quantity - quantity;
    const minQty = consumable!.minQuantity ?? 0;
    if (minQty > 0 && remainingStock <= 0) {
      triggerWebhook(
        "consumable.critical_stock",
        {
          consumableId,
          consumableName: consumable!.consumablename,
          remainingStock,
          minQuantity: minQty,
        },
        consumable!.organizationId,
      ).catch(() => {});
      notifyIntegrations("consumable.critical_stock", {
        consumableName: consumable!.consumablename,
        quantity: remainingStock,
        minQuantity: minQty,
      }).catch(logCatchError("Integration notification failed"));
    } else if (minQty > 0 && remainingStock <= minQty) {
      triggerWebhook(
        "consumable.low_stock",
        {
          consumableId,
          consumableName: consumable!.consumablename,
          remainingStock,
          minQuantity: minQty,
        },
        consumable!.organizationId,
      ).catch(() => {});
      notifyIntegrations("consumable.low_stock", {
        consumableName: consumable!.consumablename,
        quantity: remainingStock,
        minQuantity: minQty,
      }).catch(logCatchError("Integration notification failed"));
    }

    // Stock changed — bust the cached consumable list so quantities are current.
    await invalidateCacheByPrefix("consumables_all").catch(() => {});

    return NextResponse.json(checkout, { status: 201 });
  } catch (e: any) {
    const denied = apiErrorResponse(e);
    if (denied) return denied;
    if (isRequestRefusal(e)) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    logger.error("POST /api/consumable/checkout error", { error: e });

    return NextResponse.json(
      { error: "Failed to create consumable checkout" },
      { status: 500 },
    );
  }
}

export const dynamic = "force-dynamic";
