import { NextRequest, NextResponse } from "next/server";
import { escapeHtml } from "@/lib/html-escape";
import { isValidCronAuth } from "@/lib/cron-auth";
import prisma from "@/lib/prisma";
import { logger } from "@/lib/logger";
import { processEmailQueue } from "@/lib/email";
import { presentLicenceKey } from "@/lib/licence-key";
import { notifyOverdueCheckouts } from "@/lib/overdue-checkouts";
import { formatDay, utcDay } from "@/lib/calendar-days";
import { closeHeldRequests, holdsItem } from "@/lib/request-items";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  // Verify cron secret
  const authHeader = req.headers.get("authorization");
  const cronSecret = process.env.CRON_SECRET;
  if (!isValidCronAuth(authHeader, cronSecret)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const now = new Date();

    // Find approved requests with endDate in the past that haven't been returned
    const overdueRequests = await findOverdueRequests(now);

    let notified = 0;

    for (const request of overdueRequests) {
      // One failing item must not abort the run: it stays "approved" and is
      // retried by the next run.
      try {
        if (await processOverdueRequest(request)) notified++;
      } catch (error) {
        logger.error("Overdue returns: item failed", {
          requestId: request.id,
          error,
        });
      }
    }

    // A failing checkout scan must not hide the result of the request scan.
    let overdueCheckoutMails = 0;
    try {
      overdueCheckoutMails = await notifyOverdueCheckouts();
    } catch (error) {
      logger.error("Overdue returns: checkout scan failed", { error });
    }

    await processEmailQueue({ queuedSince: now.getTime() });

    logger.info("Overdue returns cron completed", {
      overdueCount: overdueRequests.length,
      notified,
      overdueCheckoutMails,
    });

    return NextResponse.json({
      success: true,
      overdueCount: overdueRequests.length,
      notified,
      overdueCheckoutMails,
    });
  } catch (error) {
    logger.error("Overdue returns cron error", { error });
    return NextResponse.json({ error: "Cron job failed" }, { status: 500 });
  }
}

type OverdueRequest = Awaited<ReturnType<typeof findOverdueRequests>>[number];

/** Returns true when notifications were queued for the request. */
async function processOverdueRequest(
  request: OverdueRequest,
): Promise<boolean> {
  const item = {
    entityType: request.entityType,
    entityId: request.entityId,
    userId: request.user.userid,
  };
  // An item that is no longer with the person ends the request instead.
  const stillHeld = await holdsItem(
    prisma,
    item.entityType,
    item.entityId,
    item.userId,
  );
  if (!stillHeld) {
    await closeHeldRequests(prisma, item);
    return false;
  }

  const entityName = await getEntityName(request.entityType, request.entityId);

  // Only notify admins within the requester's organization. Fail closed: a
  // requester without an organization notifies nobody (dropping the filter
  // would mail every admin on the platform).
  const admins = request.user.organizationId
    ? await prisma.user.findMany({
        where: {
          isadmin: true,
          isActive: true,
          organizationId: request.user.organizationId,
        },
        select: { userid: true, email: true },
      })
    : [];

  const due = request.endDate ? formatDay(request.endDate) : "an earlier date";

  // All mails and the marker land together: a crash in between must neither
  // notify again on the next run nor mark the request without mails.
  return prisma.$transaction(async (tx) => {
    // Set once; the request stays "approved" so that it can still be returned.
    const marked = await tx.itemRequest.updateMany({
      where: { id: request.id, status: "approved", overdueNotifiedAt: null },
      data: { overdueNotifiedAt: new Date() },
    });
    if (marked.count !== 1) return false;

    // Notify the user to return the item
    await tx.notification_queue.create({
      data: {
        userId: request.user.userid,
        type: "overdue_return",
        recipient: request.user.email || "",
        subject: `Overdue: Please return ${entityName}`,
        body: `Your loan of ${escapeHtml(entityName)} was due on ${escapeHtml(due)}. Please return it as soon as possible.`,
        status: "pending",
      },
    });

    for (const admin of admins) {
      await tx.notification_queue.create({
        data: {
          userId: admin.userid,
          type: "overdue_return_admin",
          recipient: admin.email || "",
          subject: `Overdue item: ${entityName}`,
          body: `${escapeHtml(`${request.user.firstname} ${request.user.lastname}`)} has not returned ${escapeHtml(entityName)} (due ${escapeHtml(due)}). Please follow up.`,
          status: "pending",
        },
      });
    }

    return true;
  });
}

/** Loans that ended before today and were not announced yet. */
function findOverdueRequests(now: Date) {
  return prisma.itemRequest.findMany({
    where: {
      status: "approved",
      // Consumables are used up: nothing is due back.
      entityType: { not: "consumable" },
      endDate: { lt: utcDay(now) },
      returnedAt: null,
      overdueNotifiedAt: null,
    },
    include: {
      user: {
        select: {
          userid: true,
          firstname: true,
          lastname: true,
          email: true,
          organizationId: true,
        },
      },
    },
  });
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
      case "licence": {
        const l = await prisma.licence.findUnique({
          where: { licenceid: entityId },
          select: { licencekey: true },
        });
        return presentLicenceKey(l?.licencekey ?? null, false) || "Unknown";
      }
    }
  } catch {
    /* DB lookup failure falls back to "Unknown" */
  }
  return "Unknown";
}
