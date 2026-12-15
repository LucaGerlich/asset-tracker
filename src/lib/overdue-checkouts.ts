import prisma from "@/lib/prisma";
import { queueEmail } from "@/lib/email";
import { escapeHtml } from "@/lib/html-escape";
import { ACTIVE_CHECKOUT_STATUSES } from "@/lib/asset-checkout";
import {
  getOrgRecipients,
  reminderMarker,
  wasAlreadyQueued,
  withMarker,
  type OrgRecipient,
} from "@/lib/notifications";

/** An item that stays overdue is reminded about once a week. */
const OVERDUE_REMINDER_DAYS = 7;

/**
 * Remind holders and admins about checked-out assets past their expected
 * return date. The holder (when the asset is checked out to a person) and the
 * admins of the asset's organisation each get one mail per weekly window.
 * Returns the number of mails queued.
 */
export async function notifyOverdueCheckouts(): Promise<number> {
  const now = new Date();
  const overdue = await prisma.assetCheckout.findMany({
    where: {
      status: { in: ACTIVE_CHECKOUT_STATUSES },
      returnDate: null,
      expectedReturn: { lt: now },
    },
    include: {
      asset: {
        select: { assetname: true, assettag: true, organizationId: true },
      },
      checkedOutToUser: {
        select: {
          userid: true,
          email: true,
          firstname: true,
          lastname: true,
          isActive: true,
          organizationId: true,
        },
      },
    },
  });

  const adminCache = new Map<string, OrgRecipient[]>();
  const getAdmins = async (organizationId: string | null) => {
    if (!organizationId) return [];
    const cached = adminCache.get(organizationId);
    if (cached) return cached;
    const admins = await getOrgRecipients(organizationId, "admin");
    adminCache.set(organizationId, admins);
    return admins;
  };

  let queued = 0;

  for (const checkout of overdue) {
    const organizationId = checkout.asset.organizationId;
    const due = checkout.expectedReturn!;
    const assetName = checkout.asset.assetname;
    const marker = reminderMarker(checkout.id, due);
    const dueText = escapeHtml(due.toLocaleDateString());
    const holder = checkout.checkedOutToUser;

    const holderMail =
      checkout.checkedOutToType === "user" &&
      holder?.email &&
      holder.isActive &&
      holder.organizationId === organizationId
        ? {
            recipient: {
              userid: holder.userid,
              email: holder.email,
              firstname: holder.firstname,
              lastname: holder.lastname,
            },
            type: "overdue_checkout",
            subject: `Overdue: Please return ${assetName}`,
            body: `<p>${escapeHtml(assetName)} (${escapeHtml(checkout.asset.assettag)}) was due back on ${dueText}. Please return it as soon as possible.</p>`,
          }
        : null;

    const holderName = holder
      ? `${holder.firstname} ${holder.lastname}`.trim()
      : "The asset";
    const adminMails = (await getAdmins(organizationId))
      .filter((admin) => admin.userid !== holder?.userid)
      .map((recipient) => ({
        recipient,
        type: "overdue_checkout_admin",
        subject: `Overdue asset: ${assetName}`,
        body: `<p>${escapeHtml(assetName)} (${escapeHtml(checkout.asset.assettag)}) was due back on ${dueText} and has not been returned (${escapeHtml(holderName)}). Please follow up.</p>`,
      }));

    for (const mail of holderMail ? [holderMail, ...adminMails] : adminMails) {
      if (
        await wasAlreadyQueued({
          recipient: mail.recipient.email,
          type: mail.type,
          subject: mail.subject,
          marker,
          windowDays: OVERDUE_REMINDER_DAYS,
        })
      ) {
        continue;
      }
      await queueEmail(
        mail.recipient.userid,
        mail.type,
        mail.recipient.email,
        mail.subject,
        withMarker(mail.body, marker),
      );
      queued++;
    }
  }

  return queued;
}
