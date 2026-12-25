import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import {
  requireApiAuth,
  requirePermission,
  requireNotDemoMode,
  requireWritableOrg,
  hasEffectivePermission,
  isAdminActor,
} from "@/lib/api-auth";
import { apiErrorResponse } from "@/lib/errors";
import {
  createReservationSchema,
  listReservationsQuerySchema,
  updateReservationSchema,
  validateBody,
} from "@/lib/validation";
import { logger, logCatchError } from "@/lib/logger";
import { createAuditLog, AUDIT_ACTIONS } from "@/lib/audit-log";
import { triggerWebhook } from "@/lib/webhooks";
import { lockItem } from "@/lib/item-lock";
import { isBlockingStatus } from "@/lib/asset-status";
import {
  assertRecipient,
  isRequestRefusal,
  MAY_NOT_REQUEST_MESSAGE,
  OWN_DECISION_MESSAGE,
} from "@/lib/request-items";
import {
  formatDay,
  isPastDay,
  reservedDuring,
  utcDay,
} from "@/lib/calendar-days";
import { notifyAfterResponse } from "@/lib/email";
import {
  notifyReservationRequest,
  notifyReservationDecision,
  notifyReservationCancelled,
} from "@/lib/notifications";

/**
 * Allowed status moves: current status -> targets. Rejected, cancelled and
 * completed reservations are final, so they cannot be re-booked.
 */
const RESERVATION_TRANSITIONS: Record<string, readonly string[]> = {
  pending: ["approved", "rejected", "cancelled"],
  approved: ["cancelled", "completed"],
};

/** Thrown inside a transaction for an expected refusal, mapped to its status. */
const OVERLAP = "RESERVATION_OVERLAP";
const ASSET_NOT_FOUND = "RESERVATION_ASSET_NOT_FOUND";

const BLOCKED = "RESERVATION_ASSET_BLOCKED";
const BLOCKED_MESSAGE = "This asset cannot be reserved in its current status";

const BOOKABLE_SELECT = {
  assetid: true,
  requestable: true,
  organizationId: true,
  statusType: { select: { statustypename: true } },
} as const;

/**
 * True when another pending or approved reservation of the asset covers part of
 * the period. The first and the last day both belong to a reservation.
 */
async function hasOverlap(
  tx: Prisma.TransactionClient,
  assetId: string,
  start: Date,
  end: Date,
  excludeId?: string,
): Promise<boolean> {
  const overlapping = await tx.assetReservation.findFirst({
    where: {
      assetId,
      ...(excludeId ? { id: { not: excludeId } } : {}),
      status: { in: ["pending", "approved"] },
      ...reservedDuring(start, end),
    },
    select: { id: true },
  });
  return overlapping !== null;
}

/** Map auth errors to their HTTP status; everything else is a 500. */
function handleReservationError(
  error: unknown,
  fallbackMessage: string,
): NextResponse {
  const denied = apiErrorResponse(error);
  if (denied) return denied;
  logger.error(fallbackMessage, { error });
  return NextResponse.json({ error: fallbackMessage }, { status: 500 });
}

// GET: List reservations, optionally filtered by assetId and/or status
export async function GET(req: NextRequest) {
  try {
    const user = await requirePermission("reservation:view");

    const query = validateBody(listReservationsQuerySchema, {
      assetId: req.nextUrl.searchParams.get("assetId") ?? undefined,
      status: req.nextUrl.searchParams.get("status") ?? undefined,
      mine: req.nextUrl.searchParams.get("mine") ?? undefined,
    });
    if (query instanceof NextResponse) return query;
    const { assetId, status, mine } = query;

    // Tenant isolation: AssetReservation has no organizationId column, so scope
    // through the asset relation.
    const where: {
      userId?: string;
      assetId?: string;
      status?: string;
      asset: { organizationId: string | null };
    } = {
      asset: { organizationId: user.organizationId ?? null },
    };
    // Without reservation:approve a caller only sees their own reservations
    if (
      mine === "true" ||
      !(await hasEffectivePermission(user, "reservation:approve"))
    ) {
      where.userId = user.id!;
    }
    if (assetId) {
      where.assetId = assetId;
    }
    if (status) {
      where.status = status;
    }

    const reservations = await prisma.assetReservation.findMany({
      where,
      include: {
        asset: {
          select: { assetid: true, assetname: true, assettag: true },
        },
        user: {
          select: { userid: true, firstname: true, lastname: true },
        },
      },
      orderBy: { startDate: "desc" },
    });

    return NextResponse.json(reservations);
  } catch (error) {
    return handleReservationError(error, "Failed to fetch reservations");
  }
}

// POST: Create a new reservation
export async function POST(req: NextRequest) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;
    const user = await requirePermission("reservation:create");
    await requireWritableOrg(user);
    if (!user.isAdmin && !user.canRequest) {
      return NextResponse.json(
        { error: MAY_NOT_REQUEST_MESSAGE },
        { status: 403 },
      );
    }

    const body = await req.json();
    const validated = validateBody(createReservationSchema, body);
    if (validated instanceof NextResponse) return validated;
    const { assetId, startDate, endDate, notes } = validated;

    if (isNaN(Date.parse(startDate)) || isNaN(Date.parse(endDate))) {
      return NextResponse.json(
        { error: "Invalid date format" },
        { status: 400 },
      );
    }
    const start = utcDay(startDate);
    const end = utcDay(endDate);

    if (start > end) {
      return NextResponse.json(
        { error: "End date must not be before start date" },
        { status: 400 },
      );
    }

    if (isPastDay(start) || isPastDay(end)) {
      return NextResponse.json(
        { error: "Reservation dates must not be in the past" },
        { status: 400 },
      );
    }

    // Verify the asset exists and belongs to the caller's organization.
    const asset = await prisma.asset.findFirst({
      where: { assetid: assetId, organizationId: user.organizationId ?? null },
      select: BOOKABLE_SELECT,
    });

    if (!asset) {
      return NextResponse.json({ error: "Asset not found" }, { status: 404 });
    }

    if (asset.requestable === false) {
      return NextResponse.json(
        { error: "Asset is not available for reservation" },
        { status: 400 },
      );
    }

    if (isBlockingStatus(asset.statusType?.statustypename)) {
      return NextResponse.json({ error: BLOCKED_MESSAGE }, { status: 409 });
    }

    // The row lock on the asset makes concurrent creates queue up, so the
    // overlap check and the insert cannot interleave.
    const organizationId = user.organizationId ?? null;
    let reservation;
    try {
      reservation = await prisma.$transaction(async (tx) => {
        if (!(await lockItem(tx, "asset", assetId, organizationId))) {
          throw new Error(ASSET_NOT_FOUND);
        }
        if (await hasOverlap(tx, assetId, start, end)) {
          throw new Error(OVERLAP);
        }
        return tx.assetReservation.create({
          data: {
            assetId,
            userId: user.id!,
            startDate: start,
            endDate: end,
            notes: notes || null,
            status: "pending",
          },
          include: {
            asset: {
              select: { assetid: true, assetname: true, assettag: true },
            },
            user: {
              select: { userid: true, firstname: true, lastname: true },
            },
          },
        });
      });
    } catch (error) {
      if (error instanceof Error && error.message === OVERLAP) {
        return NextResponse.json(
          { error: "Asset already has a reservation for the selected dates" },
          { status: 409 },
        );
      }
      if (error instanceof Error && error.message === ASSET_NOT_FOUND) {
        return NextResponse.json({ error: "Asset not found" }, { status: 404 });
      }
      throw error;
    }

    await createAuditLog({
      userId: user.id!,
      action: AUDIT_ACTIONS.REQUEST,
      entity: "AssetReservation",
      entityId: reservation.id,
      details: {
        assetId,
        startDate: start.toISOString(),
        endDate: end.toISOString(),
      },
    }).catch(logCatchError("Audit log failed"));
    await triggerWebhook(
      "asset.reserved",
      {
        reservation,
        asset: reservation.asset,
        user: reservation.user,
      },
      asset.organizationId,
    ).catch(logCatchError("Webhook failed"));

    // Notify admins about the new request (fire-and-forget)
    try {
      notifyAfterResponse(
        await notifyReservationRequest({
          assetName: reservation.asset.assetname,
          assetTag: reservation.asset.assettag,
          requesterName: `${reservation.user.firstname} ${reservation.user.lastname}`,
          startDate: formatDay(start),
          endDate: formatDay(end),
          notes: notes || null,
          organizationId: user.organizationId ?? null,
        }),
      );
    } catch (e) {
      logger.error("Failed to send reservation notification", { error: e });
    }

    return NextResponse.json(reservation, { status: 201 });
  } catch (error) {
    return handleReservationError(error, "Failed to create reservation");
  }
}

// PUT: Update reservation status
export async function PUT(req: NextRequest) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;
    const user = await requireApiAuth();
    await requireWritableOrg(user);

    const body = await req.json();
    const validated = validateBody(updateReservationSchema, body);
    if (validated instanceof NextResponse) return validated;
    const { id, status, notes } = validated;

    const existing = await prisma.assetReservation.findUnique({
      where: { id },
      include: { asset: { select: { organizationId: true } } },
    });

    // Cross-org protection: treat foreign-org reservations as not found.
    if (!existing || existing.asset.organizationId !== user.organizationId) {
      return NextResponse.json(
        { error: "Reservation not found" },
        { status: 404 },
      );
    }

    const isAdmin = await hasEffectivePermission(user, "reservation:approve");
    const isOwner = existing.userId === user.id;

    // Only admins can approve or reject
    if (status === "approved" || status === "rejected") {
      if (!isAdmin) {
        return NextResponse.json(
          {
            error:
              "You need the reservation approval permission to approve or reject reservations",
          },
          { status: 403 },
        );
      }
    }

    if (
      (status === "approved" || status === "rejected") &&
      isOwner &&
      !isAdminActor(user)
    ) {
      return NextResponse.json(
        { error: OWN_DECISION_MESSAGE },
        { status: 403 },
      );
    }

    // Completing a reservation is an admin action
    if (status === "completed" && !isAdmin) {
      return NextResponse.json(
        {
          error:
            "You need the reservation approval permission to complete reservations",
        },
        { status: 403 },
      );
    }

    // Only the creator can cancel their own (or admin can cancel any)
    if (status === "cancelled") {
      if (!isOwner && !isAdmin) {
        return NextResponse.json(
          { error: "You can only cancel your own reservations" },
          { status: 403 },
        );
      }
    }

    if (!RESERVATION_TRANSITIONS[existing.status]?.includes(status)) {
      return NextResponse.json(
        {
          error: `A reservation with status "${existing.status}" cannot be set to "${status}"`,
        },
        { status: 400 },
      );
    }

    const updateData: {
      status: string;
      notes?: string | null;
      approvedBy?: string;
      approvedAt?: Date;
    } = { status };

    if (notes !== undefined) {
      updateData.notes = notes;
    }

    // Set approval metadata when approving/rejecting
    if (status === "approved" || status === "rejected") {
      updateData.approvedBy = user.id!;
      updateData.approvedAt = new Date();
    }

    // Approving only blocks the dates; the hand-over is the normal check-out.
    // The asset lock serialises decisions and new reservations of that asset.
    const reservation = await prisma.$transaction(async (tx) => {
      if (
        !(await lockItem(
          tx,
          "asset",
          existing.assetId,
          user.organizationId ?? null,
        ))
      ) {
        throw new Error("RESERVATION_NOT_FOUND");
      }

      // Re-check the reservation status inside the transaction
      const current = await tx.assetReservation.findUnique({ where: { id } });
      if (!current) {
        throw new Error("RESERVATION_NOT_FOUND");
      }
      if (current.status !== existing.status) {
        throw new Error(`ALREADY_PROCESSED:${current.status}`);
      }

      if (status === "approved") {
        await assertRecipient(tx, existing.userId, user.organizationId ?? null);
        const asset = await tx.asset.findFirst({
          where: { assetid: existing.assetId },
          select: BOOKABLE_SELECT,
        });
        if (isBlockingStatus(asset?.statusType?.statustypename)) {
          throw new Error(BLOCKED);
        }
        if (
          await hasOverlap(
            tx,
            existing.assetId,
            current.startDate,
            current.endDate,
            id,
          )
        ) {
          throw new Error(OVERLAP);
        }
      }

      return tx.assetReservation.update({
        where: { id },
        data: updateData,
        include: {
          asset: {
            select: { assetid: true, assetname: true, assettag: true },
          },
          user: {
            select: {
              userid: true,
              firstname: true,
              lastname: true,
              email: true,
            },
          },
        },
      });
    });

    const auditAction =
      status === "approved"
        ? AUDIT_ACTIONS.APPROVE
        : status === "rejected"
          ? AUDIT_ACTIONS.REJECT
          : AUDIT_ACTIONS.UPDATE;
    await createAuditLog({
      userId: user.id!,
      action: auditAction,
      entity: "AssetReservation",
      entityId: reservation.id,
      details: { status, notes: notes ?? null },
    }).catch(logCatchError("Audit log failed"));

    if (status === "approved") {
      await triggerWebhook(
        "asset.reservation_approved",
        {
          reservation,
          asset: reservation.asset,
          user: reservation.user,
        },
        existing.asset.organizationId,
      ).catch(logCatchError("Webhook failed"));
    }

    // Notify the requester about approval/rejection (fire-and-forget)
    if (status === "approved" || status === "rejected") {
      const approverName = user.name || user.email || "Admin";
      try {
        notifyAfterResponse(
          await notifyReservationDecision({
            assetName: reservation.asset.assetname,
            assetTag: reservation.asset.assettag,
            userName: `${reservation.user.firstname} ${reservation.user.lastname}`,
            userEmail: reservation.user.email || "",
            userId: reservation.user.userid,
            startDate: formatDay(existing.startDate),
            endDate: formatDay(existing.endDate),
            status,
            approverName,
            notes: notes || null,
          }),
        );
      } catch (e) {
        logger.error("Failed to send reservation decision notification", {
          error: e,
        });
      }
    }

    if (status === "cancelled") {
      try {
        notifyAfterResponse(
          await notifyReservationCancelled({
            assetName: reservation.asset.assetname,
            assetTag: reservation.asset.assettag,
            startDate: formatDay(existing.startDate),
            endDate: formatDay(existing.endDate),
            owner: {
              userid: reservation.user.userid,
              email: reservation.user.email || "",
              name: `${reservation.user.firstname} ${reservation.user.lastname}`,
            },
            cancelledBy: {
              userid: user.id!,
              name: user.name || user.email || "Admin",
            },
            wasApproved: existing.status === "approved",
            organizationId: user.organizationId ?? null,
          }),
        );
      } catch (e) {
        logger.error("Failed to send reservation cancellation notification", {
          error: e,
        });
      }
    }

    // The address was read for the mails, not for the answer.
    const { email: _email, ...person } = reservation.user;
    return NextResponse.json({ ...reservation, user: person });
  } catch (error) {
    if (isRequestRefusal(error)) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status },
      );
    }
    if (error instanceof Error) {
      if (error.message === BLOCKED) {
        return NextResponse.json({ error: BLOCKED_MESSAGE }, { status: 409 });
      }
      if (error.message === "RESERVATION_NOT_FOUND") {
        return NextResponse.json(
          { error: "Reservation not found" },
          { status: 404 },
        );
      }
      if (error.message === OVERLAP) {
        return NextResponse.json(
          { error: "Asset already has a reservation for these dates" },
          { status: 409 },
        );
      }
      if (error.message.startsWith("ALREADY_PROCESSED:")) {
        const currentStatus = error.message.split(":")[1];
        return NextResponse.json(
          {
            error: `Reservation has already been ${currentStatus} by another admin`,
          },
          { status: 409 },
        );
      }
    }
    return handleReservationError(error, "Failed to update reservation");
  }
}

export const dynamic = "force-dynamic";
