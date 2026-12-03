import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { Prisma, PrismaClient } from "@prisma/client";
import {
  requireApiAuth,
  requireNotDemoMode,
  requireWritableOrg,
  hasEffectivePermission,
} from "@/lib/api-auth";
import { presentLicenceKey } from "@/lib/licence-key";
import { apiErrorResponse } from "@/lib/errors";
import {
  validateBody,
  createItemRequestSchema,
  updateItemRequestSchema,
} from "@/lib/validation";
import { createAuditLog, AUDIT_ACTIONS } from "@/lib/audit-log";
import { logger, logCatchError } from "@/lib/logger";
import { invalidateCacheByPrefix } from "@/lib/cache";
import {
  getOrganizationContext,
  verifyEntityOrgOwnership,
} from "@/lib/organization-context";

// Transaction client type — works with both the full PrismaClient and the
// transaction-scoped client that Prisma passes into $transaction callbacks.
type TxClient = Parameters<Parameters<PrismaClient["$transaction"]>[0]>[0];

export const dynamic = "force-dynamic";

/**
 * Allowed status moves for PUT /api/requests: current status -> targets.
 * Terminal statuses (rejected, cancelled, returned) have no way out, and an
 * approved request can only be returned, never re-approved or cancelled.
 */
const REQUEST_TRANSITIONS: Record<string, readonly string[]> = {
  pending: ["approved", "rejected", "cancelled"],
  approved: ["returned"],
  return_pending: ["returned", "cancelled"],
};

/** Cached list (src/lib/data.ts) that an approval or return of each entity type changes. */
const REQUEST_ENTITY_CACHE_KEYS: Record<string, string> = {
  asset: "user_assets_all",
  accessory: "user_accessoires_all",
  consumable: "consumables_all",
};

/** Thrown inside the PUT transaction when another writer changed the status. */
const STATUS_CONFLICT = "REQUEST_STATUS_CONFLICT";

/** Thrown inside the PUT transaction when a consumable has too little stock. */
const INSUFFICIENT_STOCK = "REQUEST_INSUFFICIENT_STOCK";

/** True for the Prisma error raised when a Serializable transaction is aborted. */
const isSerializationFailure = (error: unknown): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError &&
  error.code === "P2034";

export async function GET(req: NextRequest) {
  try {
    const user = await requireApiAuth();
    const searchParams = req.nextUrl.searchParams;
    const status = searchParams.get("status");
    const mine = searchParams.get("mine");
    const limit = searchParams.get("limit");

    // A caller without an organization owns no requests. Never drop the
    // filter: it would list every tenant's requests.
    const orgId = user.organizationId;
    if (!orgId) return NextResponse.json([]);

    // Scope all requests to user's organization
    const where: Record<string, unknown> = {
      user: { organizationId: orgId },
    };

    if (status && status !== "all") {
      where.status = status;
    }

    // Non-admins only see their own requests
    if (!user.isAdmin || mine === "true") {
      where.userId = user.id;
    }

    // Clamp to 1..100 with a NaN guard so an absent/garbage/huge limit param
    // can't skip pagination and force an unbounded query.
    const take = limit ? Math.min(Math.max(parseInt(limit) || 50, 1), 100) : 50;

    const requests = await prisma.itemRequest.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take,
      include: {
        user: {
          select: {
            userid: true,
            firstname: true,
            lastname: true,
            email: true,
          },
        },
        approver: {
          select: { userid: true, firstname: true, lastname: true },
        },
      },
    });

    // Batch-resolve entity names (avoids N+1 queries)
    const assetIds = [
      ...new Set(
        requests.filter((r) => r.entityType === "asset").map((r) => r.entityId),
      ),
    ];
    const accessoryIds = [
      ...new Set(
        requests
          .filter((r) => r.entityType === "accessory")
          .map((r) => r.entityId),
      ),
    ];
    const consumableIds = [
      ...new Set(
        requests
          .filter((r) => r.entityType === "consumable")
          .map((r) => r.entityId),
      ),
    ];
    const licenceIds = [
      ...new Set(
        requests
          .filter((r) => r.entityType === "licence")
          .map((r) => r.entityId),
      ),
    ];

    const [assets, accessories, consumables, licences] = await Promise.all([
      assetIds.length
        ? prisma.asset.findMany({
            where: { assetid: { in: assetIds } },
            select: { assetid: true, assetname: true, assettag: true },
          })
        : [],
      accessoryIds.length
        ? prisma.accessories.findMany({
            where: { accessorieid: { in: accessoryIds } },
            select: { accessorieid: true, accessoriename: true },
          })
        : [],
      consumableIds.length
        ? prisma.consumable.findMany({
            where: { consumableid: { in: consumableIds } },
            select: { consumableid: true, consumablename: true },
          })
        : [],
      licenceIds.length
        ? prisma.licence.findMany({
            where: { licenceid: { in: licenceIds } },
            select: { licenceid: true, licencekey: true },
          })
        : [],
    ]);

    // Licence keys double as the display name; only licence editors see them in full.
    const canViewKey = await hasEffectivePermission(user, "license:edit");
    const nameMap = new Map<string, string>();
    for (const a of assets)
      nameMap.set(a.assetid, `${a.assetname} (${a.assettag})`);
    for (const a of accessories) nameMap.set(a.accessorieid, a.accessoriename);
    for (const c of consumables) nameMap.set(c.consumableid, c.consumablename);
    for (const l of licences)
      nameMap.set(
        l.licenceid,
        presentLicenceKey(l.licencekey, canViewKey) || "Unnamed licence",
      );

    const enriched = requests.map((r) => ({
      ...r,
      entityName: nameMap.get(r.entityId) || "Unknown",
    }));

    return NextResponse.json(enriched);
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    logger.error("GET /api/requests error", { error });
    return NextResponse.json(
      { error: "Failed to fetch requests" },
      { status: 500 },
    );
  }
}

// POST /api/requests — create a new request
export async function POST(req: NextRequest) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;
    const user = await requireApiAuth();
    await requireWritableOrg(user);

    const body = await req.json();
    const { entityType, entityId } = body;
    const initialStatus =
      body.status === "return_pending" ? "return_pending" : "pending";

    if (!entityType || !entityId) {
      return NextResponse.json(
        { error: "entityType and entityId required" },
        { status: 400 },
      );
    }

    const validTypes = ["asset", "accessory", "consumable", "licence"];
    if (!validTypes.includes(entityType)) {
      return NextResponse.json(
        { error: "Invalid entity type" },
        { status: 400 },
      );
    }

    const details = validateBody(createItemRequestSchema, body);
    if (details instanceof NextResponse) return details;
    const { startDate, endDate, notes, quantity } = details;

    // Verify the target entity belongs to the requester's organization
    const orgContext = await getOrganizationContext();
    const orgId = orgContext?.organization?.id;
    const entityOwned = await verifyEntityOrgOwnership(
      entityType,
      entityId,
      orgId,
    );
    if (!entityOwned) {
      return NextResponse.json({ error: "Entity not found" }, { status: 404 });
    }

    // Atomic duplicate check + create inside a serializable transaction
    // to prevent the TOCTOU race where two concurrent POSTs both pass the
    // duplicate check and insert two rows.
    let request;
    try {
      request = await prisma.$transaction(
        async (tx) => {
          const existingRequest = await tx.itemRequest.findFirst({
            where: {
              entityType,
              entityId,
              userId: user.id,
              status: { notIn: ["returned", "rejected", "cancelled"] },
            },
          });

          if (initialStatus === "return_pending") {
            // Return requests are only valid if user has an approved request
            if (existingRequest && existingRequest.status !== "approved") {
              throw new Error("DUPLICATE_PENDING");
            }
          } else {
            // Regular requests blocked if any active record exists
            if (existingRequest) {
              throw new Error("DUPLICATE_ACTIVE");
            }
          }

          const created = await tx.itemRequest.create({
            data: {
              entityType,
              entityId,
              userId: user.id,
              status: initialStatus,
              startDate: startDate ? new Date(startDate) : null,
              endDate: endDate ? new Date(endDate) : null,
              notes: notes || null,
              quantity: quantity || 1,
              updatedAt: new Date(),
            },
          });

          // Set item status to "Pending" while request is being reviewed
          if (initialStatus === "pending" && entityType === "asset") {
            // The status must belong to the entity's organization: a lookup by
            // name alone could pick another tenant's "Pending".
            const pendingStatus = await tx.statusType.findFirst({
              where: {
                statustypename: { equals: "Pending", mode: "insensitive" },
                organizationId: orgId ?? null,
              },
            });
            if (pendingStatus) {
              await tx.asset.update({
                where: { assetid: entityId },
                data: {
                  statustypeid: pendingStatus.statustypeid,
                  change_date: new Date(),
                },
              });
            }
          }

          return created;
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
    } catch (error) {
      if (error instanceof Error) {
        if (error.message === "DUPLICATE_PENDING") {
          return NextResponse.json(
            { error: "You already have a pending request for this item" },
            { status: 409 },
          );
        }
        if (error.message === "DUPLICATE_ACTIVE") {
          return NextResponse.json(
            { error: "You already have an active request for this item" },
            { status: 409 },
          );
        }
      }
      // A concurrent request aborted this Serializable transaction.
      if (isSerializationFailure(error)) {
        return NextResponse.json(
          { error: "Request conflict, please retry" },
          { status: 409 },
        );
      }
      throw error;
    }

    // Audit log
    const entityName = await getEntityName(entityType, entityId);
    await createAuditLog({
      userId: user.id,
      action:
        initialStatus === "return_pending"
          ? "RETURN_REQUEST"
          : AUDIT_ACTIONS.REQUEST,
      entity: entityType,
      entityId,
      details: { entityName, status: initialStatus, notes: notes || null },
    }).catch(logCatchError("Audit log failed"));

    // Notify this org's admins (in-app via notification_queue)
    try {
      const admins = await prisma.user.findMany({
        where: {
          isadmin: true,
          isActive: true,
          organizationId: user.organizationId ?? null,
        },
        select: { userid: true, email: true },
      });
      const entityName = await getEntityName(entityType, entityId);
      for (const admin of admins) {
        await prisma.notification_queue.create({
          data: {
            userId: admin.userid,
            type: "request",
            recipient: admin.email || "",
            subject: `New ${entityType} request`,
            body: `${user.name || user.email || "A user"} requested ${entityName}`,
            status: "pending",
          },
        });
      }
    } catch {
      // notification failures shouldn't block the request
    }

    return NextResponse.json(request, { status: 201 });
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    logger.error("POST /api/requests error", { error });
    return NextResponse.json(
      { error: "Failed to create request" },
      { status: 500 },
    );
  }
}

// PUT /api/requests — approve/reject/cancel
export async function PUT(req: NextRequest) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;
    const user = await requireApiAuth();
    await requireWritableOrg(user);

    const body = await req.json();
    if (!body?.id || !body?.status) {
      return NextResponse.json(
        { error: "id and status required" },
        { status: 400 },
      );
    }
    const validated = validateBody(updateItemRequestSchema, body);
    if (validated instanceof NextResponse) return validated;
    const { id, status, notes, _expectedVersion } = validated;

    const existing = await prisma.itemRequest.findUnique({ where: { id } });
    if (!existing) {
      return NextResponse.json({ error: "Request not found" }, { status: 404 });
    }

    // Verify the request's entity belongs to admin's org
    const orgContext = await getOrganizationContext();
    const orgId = orgContext?.organization?.id;
    const entityOwned = await verifyEntityOrgOwnership(
      existing.entityType,
      existing.entityId,
      orgId,
    );
    if (!entityOwned) {
      return NextResponse.json({ error: "Request not found" }, { status: 404 });
    }

    if (
      _expectedVersion &&
      existing.updatedAt &&
      new Date(_expectedVersion).getTime() !==
        new Date(existing.updatedAt).getTime()
    ) {
      return NextResponse.json(
        {
          error:
            "This request was modified by another user. Please refresh and try again.",
        },
        { status: 409 },
      );
    }

    // Only admins can approve/reject/confirm returns
    if (
      (status === "approved" ||
        status === "rejected" ||
        status === "returned") &&
      !user.isAdmin
    ) {
      return NextResponse.json(
        { error: "Only admins can approve, reject, or confirm returns" },
        { status: 403 },
      );
    }

    // Only requester can cancel (or admin)
    if (
      status === "cancelled" &&
      existing.userId !== user.id &&
      !user.isAdmin
    ) {
      return NextResponse.json(
        { error: "You can only cancel your own requests" },
        { status: 403 },
      );
    }

    // Only moves the transition table allows. This also stops a second
    // approval from decrementing a consumable again.
    if (!REQUEST_TRANSITIONS[existing.status]?.includes(status)) {
      return NextResponse.json(
        {
          error: `A request with status "${existing.status}" cannot be set to "${status}"`,
        },
        { status: 409 },
      );
    }

    await prisma.$transaction(async (tx) => {
      const updateData: Record<string, unknown> = {
        status,
        updatedAt: new Date(),
      };

      if (notes !== undefined) updateData.notes = notes;

      if (status === "approved" || status === "rejected") {
        updateData.approvedBy = user.id;
        updateData.approvedAt = new Date();
      }

      if (status === "returned") {
        updateData.returnedAt = new Date();
      }

      // Compare-and-set on the status we validated against: if another request
      // already moved it, none of the side effects below may run.
      const moved = await tx.itemRequest.updateMany({
        where: { id, status: existing.status },
        data: updateData,
      });
      if (moved.count !== 1) throw new Error(STATUS_CONFLICT);

      // On reject/cancel, revert asset status to "Available"
      if (
        (status === "rejected" || status === "cancelled") &&
        existing.entityType === "asset" &&
        existing.status === "pending"
      ) {
        const available = await tx.statusType.findFirst({
          where: {
            statustypename: { equals: "Available", mode: "insensitive" },
            organizationId: orgId ?? null,
          },
        });
        if (available) {
          await tx.asset.update({
            where: { assetid: existing.entityId },
            data: {
              statustypeid: available.statustypeid,
              change_date: new Date(),
            },
          });
        }
      }

      // On return, unassign the item
      if (status === "returned") {
        await unassignItem(
          tx,
          existing.entityType,
          existing.entityId,
          existing.userId,
          orgId ?? null,
        );
      }

      // On approval, auto-assign the item
      if (status === "approved") {
        await autoAssignItem(
          tx,
          existing.entityType,
          existing.entityId,
          existing.userId,
          existing.quantity,
          orgId ?? null,
        );
      }

      // Clean up old terminal records (keep recent ones so user sees the outcome)
      const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
      await tx.itemRequest.deleteMany({
        where: {
          entityType: existing.entityType,
          entityId: existing.entityId,
          userId: existing.userId,
          status: { in: ["returned", "rejected", "cancelled"] },
          updatedAt: { lt: oneDayAgo },
        },
      });
    });

    // The decision changes who holds the item (or its stock): bust the cached
    // list of the entity type that was assigned, returned or decremented.
    const staleKey = REQUEST_ENTITY_CACHE_KEYS[existing.entityType];
    if (staleKey) {
      await invalidateCacheByPrefix(staleKey).catch(() => {});
    }

    // Audit log for status change
    const actionMap: Record<string, string> = {
      approved: AUDIT_ACTIONS.APPROVE,
      rejected: AUDIT_ACTIONS.REJECT,
      returned: "RETURN_CONFIRMED",
      cancelled: "CANCELLED",
    };
    const entityName = await getEntityName(
      existing.entityType,
      existing.entityId,
    );
    await createAuditLog({
      userId: user.id,
      action: actionMap[status] || status,
      entity: existing.entityType,
      entityId: existing.entityId,
      details: {
        entityName,
        previousStatus: existing.status,
        newStatus: status,
        notes: notes || null,
      },
    }).catch(logCatchError("Audit log failed"));

    try {
      const requester = await prisma.user.findUnique({
        where: { userid: existing.userId },
        select: { userid: true, email: true },
      });
      if (requester) {
        const reqEntityName = await getEntityName(
          existing.entityType,
          existing.entityId,
        );
        await prisma.notification_queue.create({
          data: {
            userId: requester.userid,
            type: "request_decision",
            recipient: requester.email || "",
            subject: `Request ${status}`,
            body: `Your request for ${reqEntityName} has been ${status}`,
            status: "pending",
          },
        });
      }
    } catch {
      // notification failures shouldn't block
    }

    return NextResponse.json({ success: true, status });
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    if (error instanceof Error && error.message === STATUS_CONFLICT) {
      return NextResponse.json(
        {
          error:
            "This request was modified by another user. Please refresh and try again.",
        },
        { status: 409 },
      );
    }
    if (error instanceof Error && error.message === INSUFFICIENT_STOCK) {
      return NextResponse.json(
        { error: "Not enough stock to approve this request" },
        { status: 409 },
      );
    }
    logger.error("PUT /api/requests error", { error });
    return NextResponse.json(
      { error: "Failed to update request" },
      { status: 500 },
    );
  }
}

async function getEntityName(
  entityType: string,
  entityId: string,
): Promise<string> {
  try {
    switch (entityType) {
      case "asset": {
        const a = await prisma.asset.findUnique({
          where: { assetid: entityId },
          select: { assetname: true },
        });
        return a?.assetname || "Unknown";
      }
      case "accessory": {
        const a = await prisma.accessories.findUnique({
          where: { accessorieid: entityId },
          select: { accessoriename: true },
        });
        return a?.accessoriename || "Unknown";
      }
      case "consumable": {
        const c = await prisma.consumable.findUnique({
          where: { consumableid: entityId },
          select: { consumablename: true },
        });
        return c?.consumablename || "Unknown";
      }
      case "licence": {
        const l = await prisma.licence.findUnique({
          where: { licenceid: entityId },
          select: { licencekey: true },
        });
        // The name ends up in notifications and mails: never the full key.
        return presentLicenceKey(l?.licencekey ?? null, false) || "Unknown";
      }
    }
  } catch {
    /* DB lookup failure falls back to "Unknown" */
  }
  return "Unknown";
}

/**
 * Idempotent auto-assignment of an item to a user.
 * Uses upsert / existence checks so calling this multiple times for the same
 * entity+user combination is a safe no-op.
 */
async function autoAssignItem(
  tx: TxClient,
  entityType: string,
  entityId: string,
  userId: string,
  quantity: number,
  organizationId: string | null,
): Promise<void> {
  switch (entityType) {
    case "asset": {
      const existingAssignment = await tx.userAssets.findFirst({
        where: { assetid: entityId, userid: userId },
      });

      if (!existingAssignment) {
        await tx.userAssets.deleteMany({
          where: { assetid: entityId },
        });
        await tx.userAssets.create({
          data: {
            assetid: entityId,
            userid: userId,
            creation_date: new Date(),
          },
        });
      }

      // Always ensure the asset status is "Active"
      const active = await tx.statusType.findFirst({
        where: {
          statustypename: { equals: "Active", mode: "insensitive" },
          organizationId,
        },
      });
      if (active) {
        await tx.asset.update({
          where: { assetid: entityId },
          data: {
            statustypeid: active.statustypeid,
            change_date: new Date(),
          },
        });
      }
      break;
    }
    case "accessory": {
      const existingAccessory = await tx.userAccessoires.findFirst({
        where: { accessorieid: entityId, userid: userId },
      });
      if (!existingAccessory) {
        await tx.userAccessoires.create({
          data: {
            accessorieid: entityId,
            userid: userId,
            creation_date: new Date(),
          },
        });
      }
      break;
    }
    case "consumable": {
      // The stock guard lives in the WHERE clause so the check and the
      // decrement are one atomic statement: concurrent approvals cannot
      // both pass a stale read and drive the quantity negative.
      const reserved = await tx.consumable.updateMany({
        where: { consumableid: entityId, quantity: { gte: quantity } },
        data: { quantity: { decrement: quantity } },
      });
      if (reserved.count === 0) {
        throw new Error(INSUFFICIENT_STOCK);
      }
      await tx.consumable_checkouts.create({
        data: { consumableId: entityId, userId, quantity },
      });
      break;
    }
    case "licence": {
      await tx.licence.update({
        where: { licenceid: entityId },
        data: { licenceduserid: userId },
      });
      break;
    }
  }
}

/**
 * Idempotent un-assignment of an item from a user.
 * If the item is already unassigned, this is a no-op (deleteMany returns 0,
 * and licence update sets null on an already-null field).
 */
async function unassignItem(
  tx: TxClient,
  entityType: string,
  entityId: string,
  userId: string,
  organizationId: string | null,
): Promise<void> {
  switch (entityType) {
    case "asset": {
      // deleteMany is inherently idempotent — returns count 0 if nothing to delete
      await tx.userAssets.deleteMany({
        where: { assetid: entityId, userid: userId },
      });
      const available = await tx.statusType.findFirst({
        where: {
          statustypename: { equals: "Available", mode: "insensitive" },
          organizationId,
        },
      });
      if (available) {
        await tx.asset.update({
          where: { assetid: entityId },
          data: {
            statustypeid: available.statustypeid,
            change_date: new Date(),
          },
        });
      }
      break;
    }
    case "accessory": {
      // deleteMany is inherently idempotent
      await tx.userAccessoires.deleteMany({
        where: { accessorieid: entityId, userid: userId },
      });
      break;
    }
    case "consumable": {
      // Consumables are consumed, no return — intentional no-op
      break;
    }
    case "licence": {
      await tx.licence.update({
        where: { licenceid: entityId },
        data: { licenceduserid: null },
      });
      break;
    }
  }
}
