import { NextRequest, NextResponse } from "next/server";
import { escapeHtml } from "@/lib/html-escape";
import prisma from "@/lib/prisma";
import { Prisma } from "@prisma/client";
import { isTransactionConflict } from "@/lib/db-errors";
import {
  requireApiAuth,
  requireNotDemoMode,
  requireWritableOrg,
  hasEffectivePermission,
  isAdminActor,
} from "@/lib/api-auth";
import { isPastDay } from "@/lib/calendar-days";
import { presentLicenceKey } from "@/lib/licence-key";
import { apiErrorResponse } from "@/lib/errors";
import {
  validateBody,
  createItemRequestSchema,
  updateItemRequestSchema,
} from "@/lib/validation";
import { createAuditLog, AUDIT_ACTIONS } from "@/lib/audit-log";
import { logger, logCatchError } from "@/lib/logger";
import { logHandOver, type HandOverEntity } from "@/lib/hand-over-audit";
import { notifyAfterResponse } from "@/lib/email";
import { getOrgRecipients } from "@/lib/notifications";
import {
  getOrganizationContext,
  verifyEntityOrgOwnership,
} from "@/lib/organization-context";
import {
  HAND_OUT_PERMISSIONS,
  MAY_NOT_REQUEST_MESSAGE,
  OWN_DECISION_MESSAGE,
  assertCanBeRequested,
  closeLostRequests,
  closedStatuses,
  handOutItem,
  holdsItem,
  invalidateItemCaches,
  isRequestRefusal,
  lockRequestedItem,
  markAssetPending,
  refuse,
  releaseAssetPending,
  takeBackItem,
} from "@/lib/request-items";

export const dynamic = "force-dynamic";

/**
 * Allowed status moves for PUT /api/requests: current status -> targets.
 * Terminal statuses (rejected, cancelled, returned) have no way out, and an
 * approved request can only be returned, never re-approved or cancelled.
 */
const REQUEST_TRANSITIONS: Record<string, readonly string[]> = {
  pending: ["approved", "rejected", "cancelled"],
  approved: ["returned"], // return_pending is only set by POST (requester)
  // Cancelling a return request puts the row back to approved: the requester
  // still holds the item.
  return_pending: ["returned", "cancelled"],
};

/** Thrown inside the PUT transaction when another writer changed the status. */
const STATUS_CONFLICT = "REQUEST_STATUS_CONFLICT";

/** True for a unique-index violation (a second open request or a second holder). */
const isUniqueViolation = (error: unknown): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError &&
  error.code === "P2002";

const DUPLICATE_ACTIVE_MESSAGE =
  "You already have an active request for this item";

const UNIQUE_CONFLICT_MESSAGE =
  "This item already has an open request from you or is held by someone else";

export async function GET(req: NextRequest) {
  try {
    const user = await requireApiAuth();
    // Addresses belong to the user list; everyone else gets names.
    const showEmail = await hasEffectivePermission(user, "user:view");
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

    // Only people who may decide on requests see everybody's
    const canApprove = await hasEffectivePermission(
      user,
      "reservation:approve",
    );
    if (!canApprove || mine === "true") {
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
            email: showEmail,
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

/**
 * The holder asks to give an item back and an approver confirms it. Their
 * approved request moves on; an item assigned directly gets a row of its own,
 * and a request still waiting for it is cancelled.
 */
function openReturn(
  entityType: string,
  entityId: string,
  userId: string,
  organizationId: string | null,
) {
  if (entityType === "consumable") {
    throw refuse(409, "Consumables are used up and cannot be returned");
  }
  return prisma.$transaction(async (tx) => {
    await lockRequestedItem(tx, entityType, entityId, organizationId);
    const item = { entityType, entityId, userId };
    const open = await tx.itemRequest.findFirst({
      where: { ...item, status: { notIn: closedStatuses(entityType) } },
    });
    if (open?.status === "return_pending") {
      throw refuse(409, "You already asked to return this item");
    }
    if (!(await holdsItem(tx, entityType, entityId, userId))) {
      throw refuse(409, "This item is not assigned to you");
    }
    const data = { status: "return_pending", updatedAt: new Date() };
    if (open) {
      // The item was assigned directly while the request was still waiting:
      // there is nothing left to decide, and the return is a row of its own.
      const next =
        open.status === "pending" ? { ...data, status: "cancelled" } : data;
      const moved = await tx.itemRequest.updateMany({
        where: { id: open.id, status: open.status },
        data: next,
      });
      if (moved.count !== 1) {
        throw refuse(409, "This request changed, please refresh and try again");
      }
      if (open.status !== "pending") return { ...open, ...next };
    }
    return tx.itemRequest.create({ data: { ...item, ...data } });
  });
}

// POST /api/requests — create a new request
export async function POST(req: NextRequest) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;
    const user = await requireApiAuth();
    await requireWritableOrg(user);

    const details = validateBody(createItemRequestSchema, await req.json());
    if (details instanceof NextResponse) return details;
    const { entityType, entityId, startDate, endDate, notes, quantity } =
      details;
    const initialStatus =
      details.status === "return_pending" ? "return_pending" : "pending";

    // Returning is always possible, asking for something new is a right.
    if (initialStatus === "pending" && !user.isAdmin && !user.canRequest) {
      return NextResponse.json(
        { error: MAY_NOT_REQUEST_MESSAGE },
        { status: 403 },
      );
    }
    if ([startDate, endDate].some((day) => day && isPastDay(day))) {
      return NextResponse.json(
        { error: "Request dates must not be in the past" },
        { status: 400 },
      );
    }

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

    const organizationId = orgId ?? null;
    let request;
    try {
      // Whoever lost the item without a return must not stand in the way of
      // the next request. Committed on its own, so a refusal keeps it.
      await prisma.$transaction(async (tx) => {
        await lockRequestedItem(tx, entityType, entityId, organizationId);
        await closeLostRequests(tx, entityType, entityId);
      });

      if (initialStatus === "return_pending") {
        request = await openReturn(
          entityType,
          entityId,
          user.id!,
          organizationId,
        );
      } else {
        // The row lock serialises concurrent requests for the same item; the
        // unique indexes are the backstop.
        request = await prisma.$transaction(async (tx) => {
          await lockRequestedItem(tx, entityType, entityId, organizationId);

          const existingRequest = await tx.itemRequest.findFirst({
            where: {
              entityType,
              entityId,
              userId: user.id,
              status: { notIn: closedStatuses(entityType) },
            },
          });
          if (existingRequest) throw refuse(409, DUPLICATE_ACTIVE_MESSAGE);

          await assertCanBeRequested(
            tx,
            entityType,
            entityId,
            organizationId,
            quantity || 1,
          );

          const created = await tx.itemRequest.create({
            data: {
              entityType,
              entityId,
              userId: user.id,
              status: "pending",
              startDate: startDate ? new Date(startDate) : null,
              endDate: endDate ? new Date(endDate) : null,
              notes: notes || null,
              quantity: quantity || 1,
              updatedAt: new Date(),
            },
          });

          if (entityType === "asset") {
            await markAssetPending(tx, entityId, organizationId);
          }

          return created;
        });
      }
    } catch (error) {
      if (isRequestRefusal(error)) {
        return NextResponse.json(
          { error: error.message },
          { status: error.status },
        );
      }
      if (isUniqueViolation(error)) {
        return NextResponse.json(
          { error: UNIQUE_CONFLICT_MESSAGE },
          { status: 409 },
        );
      }
      // A concurrent request aborted this transaction.
      if (isTransactionConflict(error)) {
        return NextResponse.json(
          { error: "Request conflict, please retry" },
          { status: 409 },
        );
      }
      throw error;
    }

    // A pending request can change the asset status.
    if (initialStatus === "pending") await invalidateItemCaches(entityType);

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
      const approvers = await getOrgRecipients(
        user.organizationId,
        "reservation:approve",
      );
      const entityName = await getEntityName(entityType, entityId);
      const requester = user.name || user.email || "A user";
      const message =
        initialStatus === "return_pending"
          ? {
              subject: "New return request",
              body: `${escapeHtml(requester)} wants to return ${escapeHtml(entityName)}. Confirm the collection under Approvals.`,
            }
          : {
              subject: `New ${entityType} request`,
              body: `${escapeHtml(requester)} requested ${escapeHtml(entityName)}`,
            };
      const queuedIds: string[] = [];
      for (const admin of approvers) {
        if (admin.userid === user.id) continue;
        const row = await prisma.notification_queue.create({
          select: { id: true },
          data: {
            userId: admin.userid,
            type: "request",
            recipient: admin.email,
            ...message,
            status: "pending",
          },
        });
        queuedIds.push(row.id);
      }
      notifyAfterResponse(queuedIds);
    } catch {
      // notification failures shouldn't block the request
    }

    return NextResponse.json(request, {
      status: initialStatus === "return_pending" ? 200 : 201,
    });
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

    // Deciding needs the approve permission (admins and Asset Managers)
    const canApprove = await hasEffectivePermission(
      user,
      "reservation:approve",
    );
    if (
      (status === "approved" ||
        status === "rejected" ||
        status === "returned") &&
      !canApprove
    ) {
      return NextResponse.json(
        {
          error:
            "You need the reservation approval permission to approve, reject, or confirm returns",
        },
        { status: 403 },
      );
    }

    // Only an administrator decides on their own request or return.
    if (
      status !== "cancelled" &&
      existing.userId === user.id &&
      !isAdminActor(user)
    ) {
      return NextResponse.json(
        { error: OWN_DECISION_MESSAGE },
        { status: 403 },
      );
    }

    // Handing an item out also needs that item type's own permission.
    if (status === "approved") {
      const handOutPermission = HAND_OUT_PERMISSIONS[existing.entityType];
      if (
        !handOutPermission ||
        !(await hasEffectivePermission(user, handOutPermission))
      ) {
        return NextResponse.json(
          {
            error: "You do not have the permission to hand out this item type",
          },
          { status: 403 },
        );
      }
    }

    // Only requester can cancel (or admin)
    if (status === "cancelled" && existing.userId !== user.id && !canApprove) {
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

    const organizationId = orgId ?? null;
    // A cancelled return goes back to what it was: an approval, or for a
    // directly assigned item no request at all.
    const storedStatus =
      existing.status === "return_pending" &&
      status === "cancelled" &&
      existing.approvedAt
        ? "approved"
        : status;
    const heldBefore = await prisma.$transaction(async (tx) => {
      // Decisions on one item run one after the other.
      await lockRequestedItem(
        tx,
        existing.entityType,
        existing.entityId,
        organizationId,
      );

      const updateData: Record<string, unknown> = {
        status: storedStatus,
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

      // They may have got it, or given it back, without this request.
      const held = await holdsItem(
        tx,
        existing.entityType,
        existing.entityId,
        existing.userId,
      );

      // On reject/cancel, an asset that only waited for this request is freed
      if (
        (status === "rejected" || status === "cancelled") &&
        existing.entityType === "asset" &&
        existing.status === "pending"
      ) {
        await releaseAssetPending(tx, existing.entityId, organizationId);
      }

      // On return, take the item back
      if (status === "returned") {
        await takeBackItem(tx, {
          entityType: existing.entityType,
          entityId: existing.entityId,
          userId: existing.userId,
          organizationId,
        });
      }

      // On approval, hand the item to the requester
      if (status === "approved") {
        await handOutItem(tx, {
          entityType: existing.entityType,
          entityId: existing.entityId,
          userId: existing.userId,
          quantity: existing.quantity,
          organizationId,
          actorId: user.id,
        });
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
      return held;
    });

    // The decision changes who holds the item (or its stock): bust the cached
    // list of the entity type that was assigned, returned or decremented.
    await invalidateItemCaches(existing.entityType);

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
        newStatus: storedStatus,
        notes: notes || null,
      },
    }).catch(logCatchError("Audit log failed"));

    // The history of the person lists what they got and gave back.
    if (
      (status === "approved" && !heldBefore) ||
      (status === "returned" && heldBefore)
    ) {
      await logHandOver({
        action: status === "approved" ? "ASSIGN" : "UNASSIGN",
        entity:
          existing.entityType === "licence"
            ? "license"
            : (existing.entityType as HandOverEntity),
        entityId: existing.entityId,
        actorId: user.id,
        organizationId,
        userId: existing.userId,
        ...(existing.entityType === "consumable"
          ? { details: { quantity: existing.quantity } }
          : {}),
      });
    }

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
        // A cancelled return says nothing about the request itself.
        const message =
          existing.status === "return_pending" && status === "cancelled"
            ? {
                subject: "Return request cancelled",
                body: `The request to return ${escapeHtml(reqEntityName)} has been cancelled. It stays assigned to you.`,
              }
            : {
                subject: `Request ${storedStatus}`,
                body: `Your request for ${escapeHtml(reqEntityName)} has been ${storedStatus}`,
              };
        const row = await prisma.notification_queue.create({
          select: { id: true },
          data: {
            userId: requester.userid,
            type: "request_decision",
            recipient: requester.email || "",
            ...message,
            status: "pending",
          },
        });
        if (requester.email) notifyAfterResponse([row.id]);
      }
    } catch {
      // notification failures shouldn't block
    }

    return NextResponse.json({ success: true, status: storedStatus });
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
    if (isRequestRefusal(error)) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status },
      );
    }
    if (isUniqueViolation(error)) {
      return NextResponse.json(
        { error: UNIQUE_CONFLICT_MESSAGE },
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
