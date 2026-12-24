import { createAuditLog, AUDIT_ACTIONS, AUDIT_ENTITIES } from "@/lib/audit-log";
import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import {
  requireApiAuth,
  requireNotDemoMode,
  requireWritableOrg,
} from "@/lib/api-auth";
import { apiErrorResponse } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { ticketCommentSchema, validateBody } from "@/lib/validation";
import {
  notifyTicketComment,
  notifyTicketCommentToStaff,
} from "@/lib/notifications";
import { notifyAfterResponse, notifyEvent } from "@/lib/email";

// POST /api/tickets/[id]/comments
// Add a comment to a ticket
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;

    const user = await requireApiAuth();
    await requireWritableOrg(user);
    const { id } = await params;
    const data = validateBody(ticketCommentSchema, await req.json());
    if (data instanceof NextResponse) return data;
    const { comment } = data;

    // A ticket belongs to the organization of its creator. A caller without an
    // organization owns none: never widen the lookup to every organization
    // (the comment is also emailed to the creator).
    const orgId = user.organizationId;
    if (!orgId) {
      return NextResponse.json({ error: "Ticket not found" }, { status: 404 });
    }

    // Verify user has access to this ticket
    const ticket = await prisma.tickets.findFirst({
      where: {
        id,
        user_tickets_createdByTouser: { organizationId: orgId },
      },
      include: {
        user_tickets_createdByTouser: {
          select: {
            userid: true,
            firstname: true,
            lastname: true,
            email: true,
          },
        },
      },
    });

    if (!ticket) {
      return NextResponse.json({ error: "Ticket not found" }, { status: 404 });
    }

    // Users can only comment on their own tickets or if they're admin
    if (!user.isAdmin && ticket.createdBy !== user.id) {
      return NextResponse.json(
        { error: "Forbidden: You can only comment on your own tickets" },
        { status: 403 },
      );
    }

    const ticketComment = await prisma.ticket_comments.create({
      data: {
        ticketId: id,
        userId: user.id!,
        comment,
      },
      include: {
        user: {
          select: {
            userid: true,
            username: true,
            firstname: true,
            lastname: true,
          },
        },
      },
    });

    // Without the text: the comment lives on the ticket.
    await createAuditLog({
      userId: user.id ?? null,
      action: AUDIT_ACTIONS.CREATE,
      entity: AUDIT_ENTITIES.TICKET,
      entityId: id,
      details: { title: ticket.title, commentId: ticketComment.id },
    });

    // Fire-and-forget: notify ticket creator about the new comment (skip self-notifications)
    const creator = ticket.user_tickets_createdByTouser;
    if (creator?.email && creator.userid !== user.id) {
      const commenterName = ticketComment.user
        ? `${ticketComment.user.firstname} ${ticketComment.user.lastname}`
        : "Someone";
      const creatorName = `${creator.firstname} ${creator.lastname}`;
      try {
        notifyAfterResponse(
          await notifyTicketComment(
            ticket.title,
            id,
            creator.email,
            creator.userid,
            creatorName,
            commenterName,
            comment,
          ),
        );
      } catch (e) {
        logger.error("Failed to send ticket comment notification", {
          error: e,
        });
      }
    }

    // The assignee hears about every comment but their own (the creator has
    // the mail above); admins only when the creator writes to an unassigned
    // ticket.
    const assigneeId = ticket.assignedTo;
    const staffToNotify = assigneeId
      ? assigneeId !== user.id && assigneeId !== ticket.createdBy
      : ticket.createdBy === user.id;
    if (staffToNotify) {
      await notifyEvent("ticket comment", () =>
        notifyTicketCommentToStaff({
          ticketTitle: ticket.title,
          assigneeId,
          commenterId: user.id!,
          commenterName: ticketComment.user
            ? `${ticketComment.user.firstname} ${ticketComment.user.lastname}`
            : "Someone",
          commentText: comment,
          organizationId: orgId,
        }),
      );
    }

    return NextResponse.json(ticketComment, { status: 201 });
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    logger.error("POST /api/tickets/[id]/comments error", { error });
    return NextResponse.json(
      { error: "Failed to add comment" },
      { status: 500 },
    );
  }
}

export const dynamic = "force-dynamic";
