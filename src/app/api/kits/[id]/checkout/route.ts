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
import { checkOutKit } from "@/lib/kit-checkout";
import { getKitItemNames } from "@/lib/kit-items";
import { apiLicenceRights } from "@/lib/licence-access";
import { NO_LICENCE_RIGHTS } from "@/lib/licence-key";
import { isTransactionConflict } from "@/lib/db-errors";
import { kitCheckoutSchema, validateBody } from "@/lib/validation";
import { logHandOver, type HandOverEntity } from "@/lib/hand-over-audit";

/** An asset line results in one entry per asset handed out. */
const KIT_LINE_ENTITIES: Record<string, HandOverEntity> = {
  asset_category: "asset",
  accessory: "accessory",
  licence: "license",
  component: "component",
};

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

    const body = validateBody(kitCheckoutSchema, await req.json());
    if (body instanceof NextResponse) return body;
    const { userId, notes } = body;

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

    const rights = await apiLicenceRights(authUser);

    // Every item is held by a row lock while it is handed out, so concurrent
    // hand-outs queue up instead of taking the same asset or seat.
    const results = await prisma.$transaction(async (tx) => {
      const refusal = await checkRecipient(tx, userId, orgId);
      if (refusal) {
        throw refuse(refusalStatus(refusal), REFUSAL_MESSAGES[refusal]);
      }
      return checkOutKit(tx, {
        kit,
        userId,
        organizationId: orgId,
        actorId: authUser.id!,
        rights,
        notes: notes || `Kit checkout: ${kit.name}`,
      });
    });

    await Promise.all(
      [
        "assets_all",
        "user_assets_all",
        "asset_status_distribution",
        "user_accessoires_all",
        "licences_all",
        "components_all",
      ].map((prefix) => invalidateCacheByPrefix(prefix).catch(() => {})),
    );

    // The history shows names; assets carry theirs, the other lines are named
    // by the kit item.
    const names = await getKitItemNames(
      prisma,
      kit.items,
      orgId,
      NO_LICENCE_RIGHTS,
    );
    const handedOut = results.map((result) => {
      if (result.entityType === "asset_category") return result.detail;
      const name = names.get(result.entityId);
      const line = kit.items.find((item) => item.entityId === result.entityId);
      return result.entityType === "component"
        ? `${line?.quantity} x ${name}`
        : name;
    });

    await createAuditLog({
      userId: authUser.id,
      action: AUDIT_ACTIONS.CREATE,
      entity: AUDIT_ENTITIES.KIT,
      entityId: id,
      details: {
        type: "kit_checkout",
        kitName: kit.name,
        targetUser: `${targetUser.firstname} ${targetUser.lastname}`,
        items: handedOut.join(", "),
      },
    });

    // The kit's entry above says what left; each item and the person get
    // their own history line. A component goes into an asset, not to the
    // person, and is returned from there.
    const holder = results.find(
      (r) => r.entityType === "asset_category" && r.status === "checked_out",
    );
    for (const result of results) {
      if (result.status === "already_assigned") continue;
      const line = kit.items.find((item) => item.entityId === result.entityId);
      await logHandOver({
        action: "ASSIGN",
        entity: KIT_LINE_ENTITIES[result.entityType],
        entityId: result.entityId,
        actorId: authUser.id,
        organizationId: orgId,
        userId: result.entityType === "component" ? undefined : userId,
        details: {
          kit: kit.name,
          ...(result.entityType === "component"
            ? {
                asset: holder?.detail,
                assetId: holder?.entityId,
                quantity: line?.quantity,
              }
            : {}),
        },
      });
    }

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
      isTransactionConflict(e) ||
      (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")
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
