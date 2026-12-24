import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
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
import { validateBody, assignLicenceSeatSchema } from "@/lib/validation";
import { triggerWebhook } from "@/lib/webhooks";
import { notifyIntegrations } from "@/lib/integrations/slack-teams";
import { checkRecipient } from "@/lib/item-recipient";
import { REFUSAL_MESSAGES, refusalStatus } from "@/lib/asset-assignment";
import { isRequestRefusal, refuse } from "@/lib/request-items";
import { logger, logCatchError } from "@/lib/logger";
import { assignLicenceSeat } from "@/lib/licence-seats";

// GET /api/licence/seats?licenceId=...
export async function GET(req: Request) {
  try {
    const user = await requirePermission("license:view");

    const { searchParams } = new URL(req.url);
    const licenceId = searchParams.get("licenceId");

    if (!licenceId) {
      return NextResponse.json(
        { error: "licenceId query parameter is required" },
        { status: 400 },
      );
    }

    const licence = await prisma.licence.findFirst({
      where: {
        licenceid: licenceId,
        organizationId: user.organizationId ?? null,
      },
      select: { licenceid: true, seatCount: true },
    });

    if (!licence) {
      return NextResponse.json({ error: "Licence not found" }, { status: 404 });
    }

    const seats = await prisma.licenceSeatAssignment.findMany({
      where: {
        licenceId,
        unassignedAt: null,
      },
      include: {
        user: {
          select: {
            userid: true,
            firstname: true,
            lastname: true,
            email: true,
          },
        },
        assignedByUser: {
          select: {
            userid: true,
            firstname: true,
            lastname: true,
            email: true,
          },
        },
      },
      orderBy: { seatNumber: "asc" },
    });

    const assignedSeats = seats.length;

    return NextResponse.json(
      {
        seats,
        totalSeats: licence.seatCount,
        assignedSeats,
        availableSeats: licence.seatCount - assignedSeats,
      },
      { status: 200 },
    );
  } catch (e: any) {
    const denied = apiErrorResponse(e);
    if (denied) return denied;
    logger.error("GET /api/licence/seats error", { error: e });

    return NextResponse.json(
      { error: "Failed to fetch seat assignments" },
      { status: 500 },
    );
  }
}

// POST /api/licence/seats
export async function POST(req: Request) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;
    const admin = await requirePermission("license:assign");
    await requireWritableOrg(admin);

    const body = await req.json();

    const data = validateBody(assignLicenceSeatSchema, body);
    if (data instanceof NextResponse) return data;

    const { licenceId, userId, notes } = data;

    const foreign = await findForeignReference(admin.organizationId, {
      user: userId,
    });
    if (foreign) {
      return NextResponse.json(foreignReferenceError(foreign), {
        status: 400,
      });
    }

    // Serializable isolation prevents two concurrent assignments from both
    // passing the seat-count check (over-assignment) or computing the same
    // seatNumber. On conflict PostgreSQL aborts one tx (P2034) — surfaced as 409.
    const assignment = await prisma.$transaction(
      async (tx) => {
        const licence = await tx.licence.findFirst({
          where: {
            licenceid: licenceId,
            organizationId: admin.organizationId ?? null,
          },
          select: { licenceid: true, seatCount: true },
        });

        if (!licence) {
          throw new Error("Licence not found");
        }

        const refusal = await checkRecipient(
          tx,
          userId,
          admin.organizationId ?? null,
        );
        if (refusal) {
          throw refuse(refusalStatus(refusal), REFUSAL_MESSAGES[refusal]);
        }

        // Count active seat assignments
        const activeCount = await tx.licenceSeatAssignment.count({
          where: {
            licenceId,
            unassignedAt: null,
          },
        });

        if (activeCount >= licence.seatCount) {
          throw new Error("No available seats for this licence");
        }

        const seat = await assignLicenceSeat(tx, {
          licenceId,
          userId,
          assignedBy: admin.id ?? null,
          notes,
        });

        if (seat.outcome === "already_assigned") {
          throw new Error("User is already assigned to this licence");
        }

        return tx.licenceSeatAssignment.findUniqueOrThrow({
          where: { id: seat.id },
          include: {
            user: {
              select: {
                userid: true,
                firstname: true,
                lastname: true,
                email: true,
              },
            },
            assignedByUser: {
              select: {
                userid: true,
                firstname: true,
                lastname: true,
                email: true,
              },
            },
          },
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );

    await createAuditLog({
      userId: admin.id ?? null,
      action: AUDIT_ACTIONS.ASSIGN,
      entity: AUDIT_ENTITIES.LICENCE_SEAT,
      entityId: assignment.id,
      details: {
        licenceId,
        userId,
        seatNumber: assignment.seatNumber,
      },
    });

    triggerWebhook(
      "license.seat_assigned",
      {
        assignmentId: assignment.id,
        licenceId,
        userId,
        seatNumber: assignment.seatNumber,
        userName:
          `${assignment.user.firstname ?? ""} ${assignment.user.lastname ?? ""}`.trim(),
      },
      admin.organizationId,
    ).catch(() => {});

    // Slack/Teams notifications
    notifyIntegrations("license.seat_assigned", {
      assignmentId: assignment.id,
      licenceId,
      userId,
      seatNumber: assignment.seatNumber,
      userName:
        `${assignment.user.firstname ?? ""} ${assignment.user.lastname ?? ""}`.trim(),
    }).catch(logCatchError("Integration notification failed"));

    return NextResponse.json(assignment, { status: 201 });
  } catch (e: any) {
    const denied = apiErrorResponse(e);
    if (denied) return denied;
    if (isRequestRefusal(e)) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    logger.error("POST /api/licence/seats error", { error: e });

    if (e.message === "Licence not found") {
      return NextResponse.json({ error: e.message }, { status: 404 });
    }
    if (
      e.message === "No available seats for this licence" ||
      e.message === "User is already assigned to this licence"
    ) {
      return NextResponse.json({ error: e.message }, { status: 409 });
    }
    // Unique-constraint collision on seatNumber or a serialization abort under
    // concurrent assignment — the client should simply retry.
    if (
      e instanceof Prisma.PrismaClientKnownRequestError &&
      (e.code === "P2002" || e.code === "P2034")
    ) {
      return NextResponse.json(
        { error: "Seat assignment conflict, please retry" },
        { status: 409 },
      );
    }

    return NextResponse.json(
      { error: "Failed to assign licence seat" },
      { status: 500 },
    );
  }
}

export const dynamic = "force-dynamic";
