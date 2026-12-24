/**
 * Notification Service
 * Handles sending notifications for various events
 */

import prisma from "./prisma";
import { presentLicenceKey } from "./licence-key";
import { utcDay } from "./calendar-days";
import {
  queueEmail,
  emailTemplates,
  renderTemplate,
  renderTextTemplate,
} from "./email";
import { escapeHtml } from "@/lib/html-escape";
import { DEFAULT_ROLES, type Permission } from "./rbac";

interface AssetNotificationData {
  assetId: string;
  assetName: string;
  assetTag: string;
  serialNumber?: string;
}

interface UserNotificationData {
  userId: string;
  userName: string;
  userEmail: string;
}

interface OrgAdmin {
  userid: string;
  email: string | null;
}

/**
 * Build a memoized resolver that returns the active admins for a given
 * organization. Used by cron checks that iterate many entities so each org's
 * admins are fetched at most once — and never leaked to another tenant.
 */
function orgAdminResolver(): (
  organizationId: string | null,
) => Promise<OrgAdmin[]> {
  const cache = new Map<string | null, OrgAdmin[]>();
  return async (organizationId: string | null) => {
    // Fail closed: an item without an organization has no admins to tell
    // (matching `organizationId: null` would reach every org-less admin).
    if (!organizationId) return [];
    if (!cache.has(organizationId)) {
      cache.set(
        organizationId,
        await prisma.user.findMany({
          where: { isadmin: true, isActive: true, organizationId },
          select: { userid: true, email: true },
        }),
      );
    }
    return cache.get(organizationId)!;
  };
}

export interface OrgRecipient {
  userid: string;
  email: string;
  firstname: string;
  lastname: string;
}

/**
 * Active users of one organisation who should hear about something that needs
 * a given permission: admins always (they hold every permission), plus users
 * whose roles grant it. Users without any role fall back to the default user
 * role, as in getUserPermissions. Fails closed without an organisation.
 */
export async function getOrgRecipients(
  organizationId: string | null | undefined,
  permission: Permission | "admin",
): Promise<OrgRecipient[]> {
  if (!organizationId) return [];

  const audience: Record<string, unknown>[] = [{ isadmin: true }];
  if (permission !== "admin") {
    audience.push({
      roles: { some: { role: { permissions: { has: permission } } } },
    });
    if ((DEFAULT_ROLES.user.permissions as Permission[]).includes(permission)) {
      audience.push({ roles: { none: {} } });
    }
  }

  const users = await prisma.user.findMany({
    where: {
      organizationId,
      isActive: true,
      email: { not: null },
      OR: audience,
    },
    select: { userid: true, email: true, firstname: true, lastname: true },
  });

  return users.flatMap((u) => (u.email ? [{ ...u, email: u.email }] : []));
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** How long a low-stock alert for an unchanged item stays suppressed. */
const LOW_STOCK_REMINDER_DAYS = 7;

interface QueuedEmailKey {
  recipient: string;
  type: string;
  subject: string;
  /** Reminder marker (see reminderMarker) that appears in the queued body. */
  marker: string;
  windowDays: number;
}

/**
 * Marker that identifies one reminder: the entity AND the due/expiry date it
 * is about. Entity ids are fixed-length UUIDs and the date is ISO, so one
 * marker is never a substring of another, and a recurring item (such as a
 * daily maintenance schedule) gets a fresh marker for each cycle.
 */
export function reminderMarker(entityId: string, dueDate: Date): string {
  return `ref:${entityId}:${new Date(dueDate).toISOString().slice(0, 10)}`;
}

/** Append the marker to the mail as an invisible HTML comment. */
export function withMarker(html: string, marker: string): string {
  return `${html}\n<!-- ${marker} -->`;
}

/**
 * Whether an email for this recipient, type and entity was already queued
 * within the notification window. The cron re-evaluates every item inside its
 * 30-/7-day window daily; without this check each item mailed once per run.
 * The queue has no entity column, so the reminder is identified by subject
 * plus a marker (see reminderMarker) that the queued body contains.
 */
export async function wasAlreadyQueued(key: QueuedEmailKey): Promise<boolean> {
  const existing = await prisma.notification_queue.findFirst({
    where: {
      recipient: key.recipient,
      type: key.type,
      subject: key.subject,
      body: { contains: escapeHtml(key.marker) },
      createdAt: { gte: new Date(Date.now() - key.windowDays * DAY_MS) },
    },
    select: { id: true },
  });
  return existing !== null;
}

/** Memoized admin lookup per organisation, for checks that visit many items. */
function orgAdminRecipientResolver(): (
  organizationId: string | null | undefined,
) => Promise<OrgRecipient[]> {
  const cache = new Map<string, OrgRecipient[]>();
  return async (organizationId) => {
    if (!organizationId) return [];
    const cached = cache.get(organizationId);
    if (cached) return cached;
    const admins = await getOrgRecipients(organizationId, "admin");
    cache.set(organizationId, admins);
    return admins;
  };
}

/**
 * The assignee of an item, if they may be told about it: active, with an
 * email address, and in the item's organisation.
 */
function assigneeRecipient(
  user:
    | {
        userid: string;
        email: string | null;
        firstname: string;
        lastname: string;
        isActive?: boolean;
        organizationId?: string | null;
      }
    | null
    | undefined,
  organizationId: string | null | undefined,
): OrgRecipient | null {
  if (!user?.email || user.isActive === false) return null;
  if ((user.organizationId ?? null) !== (organizationId ?? null)) return null;
  return {
    userid: user.userid,
    email: user.email,
    firstname: user.firstname,
    lastname: user.lastname,
  };
}

/** Assignee first, then the admins; one entry per person. */
function mergeRecipients(
  ...groups: (OrgRecipient | null | readonly OrgRecipient[])[]
): OrgRecipient[] {
  const merged = new Map<string, OrgRecipient>();
  for (const group of groups) {
    if (!group) continue;
    for (const r of Array.isArray(group) ? group : [group as OrgRecipient]) {
      if (!merged.has(r.userid)) merged.set(r.userid, r);
    }
  }
  return [...merged.values()];
}

/**
 * Send asset assignment notification
 */
export async function notifyAssetAssignment(
  asset: AssetNotificationData,
  user: UserNotificationData,
): Promise<string[]> {
  const prefs = await getUserNotificationPrefs(user.userId);
  if (!prefs.emailAssignments) return [];

  const template = emailTemplates.assetAssignment;
  const html = renderTemplate(template.html, {
    userName: user.userName,
    assetName: asset.assetName,
    assetTag: asset.assetTag,
    serialNumber: asset.serialNumber || "N/A",
    assignedDate: new Date().toLocaleDateString(),
  });

  const subject = renderTextTemplate(template.subject, {
    assetName: asset.assetName,
  });

  const id = await queueEmail(
    user.userId,
    "assignment",
    user.userEmail,
    subject,
    html,
  );
  return [id];
}

/**
 * Send asset unassignment notification
 */
export async function notifyAssetUnassignment(
  asset: AssetNotificationData,
  user: UserNotificationData,
): Promise<string[]> {
  const prefs = await getUserNotificationPrefs(user.userId);
  if (!prefs.emailUnassignments) return [];

  const template = emailTemplates.assetUnassignment;
  const html = renderTemplate(template.html, {
    userName: user.userName,
    assetName: asset.assetName,
    assetTag: asset.assetTag,
    unassignedDate: new Date().toLocaleDateString(),
  });

  const subject = renderTextTemplate(template.subject, {
    assetName: asset.assetName,
  });

  const id = await queueEmail(
    user.userId,
    "unassignment",
    user.userEmail,
    subject,
    html,
  );
  return [id];
}

/**
 * Notify the people of a single organization who can approve reservations
 * about a new request. Scoped by organizationId so tenants never receive other
 * orgs' requests.
 */
export async function notifyReservationRequest(reservation: {
  assetName: string;
  assetTag: string;
  requesterName: string;
  startDate: string;
  endDate: string;
  notes: string | null;
  organizationId: string | null;
}): Promise<string[]> {
  const approvers = await getOrgRecipients(
    reservation.organizationId,
    "reservation:approve",
  );

  const template = emailTemplates.reservationRequest;
  const subject = renderTextTemplate(template.subject, {
    assetName: reservation.assetName,
  });
  const html = renderTemplate(template.html, {
    requesterName: reservation.requesterName,
    assetName: reservation.assetName,
    assetTag: reservation.assetTag,
    startDate: reservation.startDate,
    endDate: reservation.endDate,
    notes: reservation.notes || "None",
  });

  const ids: string[] = [];
  for (const approver of approvers) {
    ids.push(
      await queueEmail(
        approver.userid,
        "reservation_request",
        approver.email,
        subject,
        html,
      ),
    );
  }
  return ids;
}

/**
 * Notify the requester about their reservation approval or rejection
 */
export async function notifyReservationDecision(decision: {
  assetName: string;
  assetTag: string;
  userName: string;
  userEmail: string;
  userId: string;
  startDate: string;
  endDate: string;
  status: "approved" | "rejected";
  approverName: string;
  notes: string | null;
}): Promise<string[]> {
  const template =
    decision.status === "approved"
      ? emailTemplates.reservationApproved
      : emailTemplates.reservationRejected;

  const subject = renderTextTemplate(template.subject, {
    assetName: decision.assetName,
  });
  const html = renderTemplate(template.html, {
    userName: decision.userName,
    assetName: decision.assetName,
    assetTag: decision.assetTag,
    startDate: decision.startDate,
    endDate: decision.endDate,
    approverName: decision.approverName,
    notes: decision.notes || "No reason provided",
  });

  const id = await queueEmail(
    decision.userId,
    `reservation_${decision.status}`,
    decision.userEmail,
    subject,
    html,
  );
  return [id];
}

/**
 * A cancelled reservation: the owner hears when someone else cancelled it, the
 * approvers when the owner gave up one that was already approved.
 */
export async function notifyReservationCancelled(cancellation: {
  assetName: string;
  assetTag: string;
  startDate: string;
  endDate: string;
  owner: { userid: string; email: string; name: string };
  cancelledBy: { userid: string; name: string };
  wasApproved: boolean;
  organizationId: string | null;
}): Promise<string[]> {
  const { owner, cancelledBy, wasApproved, organizationId } = cancellation;
  let recipients: { userid: string; email: string }[] = [];
  if (cancelledBy.userid !== owner.userid) {
    recipients = owner.email ? [owner] : [];
  } else if (wasApproved) {
    const approvers = await getOrgRecipients(
      organizationId,
      "reservation:approve",
    );
    recipients = approvers.filter((a) => a.userid !== owner.userid);
  }

  const template = emailTemplates.reservationCancelled;
  const data = {
    assetName: cancellation.assetName,
    assetTag: cancellation.assetTag,
    startDate: cancellation.startDate,
    endDate: cancellation.endDate,
    userName: owner.name,
    cancelledBy: cancelledBy.name,
  };
  const ids: string[] = [];
  for (const recipient of recipients) {
    ids.push(
      await queueEmail(
        recipient.userid,
        "reservation_cancelled",
        recipient.email,
        renderTextTemplate(template.subject, data),
        renderTemplate(template.html, data),
      ),
    );
  }
  return ids;
}

/**
 * Check and notify about expiring licenses: whoever holds the licence, directly
 * or through a seat, and the admins of its organisation for one nobody holds.
 */
export async function checkExpiringLicenses(): Promise<number> {
  const defaultDays = 30;

  const now = new Date();
  const maxDate = new Date(now);
  maxDate.setDate(maxDate.getDate() + defaultDays);

  const expiringLicenses = await prisma.licence.findMany({
    where: {
      expirationdate: {
        gte: now,
        lte: maxDate,
      },
    },
    include: {
      user: true,
      licenceCategoryType: true,
      seatAssignments: {
        where: { unassignedAt: null },
        include: { user: true },
      },
    },
  });

  const getAdmins = orgAdminRecipientResolver();
  let notified = 0;

  for (const license of expiringLicenses) {
    const holders = [
      license.user,
      ...license.seatAssignments.map((seat) => seat.user),
    ].map((user) => assigneeRecipient(user, license.organizationId));
    // A held licence only concerns its holders; an unassigned one would
    // otherwise expire unnoticed, so the admins hear about it.
    const assigned = Boolean(
      license.licenceduserid ||
      license.user ||
      license.seatAssignments.length > 0,
    );
    const recipients = assigned
      ? mergeRecipients(...holders)
      : await getAdmins(license.organizationId);

    const daysRemaining = Math.ceil(
      (new Date(license.expirationdate!).getTime() - now.getTime()) /
        (1000 * 60 * 60 * 24),
    );
    const template = assigned
      ? emailTemplates.licenseExpiring
      : emailTemplates.licenseExpiringUnassigned;
    const licenseName = license.licenceCategoryType.licencecategorytypename;
    const subject = renderTextTemplate(template.subject, { licenseName });
    const marker = reminderMarker(license.licenceid, license.expirationdate!);

    for (const recipient of recipients) {
      const prefs = await getUserNotificationPrefs(recipient.userid);
      if (!prefs.emailLicenseExpiry) continue;

      if (
        await wasAlreadyQueued({
          recipient: recipient.email,
          type: "license_expiry",
          subject,
          marker,
          windowDays: defaultDays,
        })
      ) {
        continue;
      }

      const html = renderTemplate(template.html, {
        userName: `${recipient.firstname} ${recipient.lastname}`,
        licenseName,
        licenseKey: presentLicenceKey(license.licencekey, false) || "N/A",
        expirationDate: new Date(license.expirationdate!).toLocaleDateString(),
        daysRemaining: daysRemaining.toString(),
      });

      await queueEmail(
        recipient.userid,
        "license_expiry",
        recipient.email,
        subject,
        withMarker(html, marker),
      );
      notified++;
    }
  }

  return notified;
}

/**
 * Check and notify about maintenance due: the assignee and the admins of the
 * asset's organisation.
 */
export async function checkMaintenanceDue(): Promise<number> {
  const defaultDays = 7;

  const now = new Date();
  const maxDate = new Date(now);
  maxDate.setDate(maxDate.getDate() + defaultDays);

  const dueMaintenance = await prisma.maintenance_schedules.findMany({
    where: {
      isActive: true,
      // Past due schedules stay in until somebody completes them.
      nextDueDate: { lte: maxDate },
    },
    include: {
      asset: true,
      user: true,
    },
  });

  const getAdmins = orgAdminRecipientResolver();
  let notified = 0;

  for (const maintenance of dueMaintenance) {
    const organizationId = maintenance.asset.organizationId;
    const overdue = maintenance.nextDueDate < utcDay(now);
    const assignee = assigneeRecipient(maintenance.user, organizationId);
    // Upcoming work concerns the assignee and the admins; an overdue reminder
    // repeats, so it goes to the assignee, or to the admins without one.
    const recipients =
      overdue && assignee
        ? [assignee]
        : mergeRecipients(assignee, await getAdmins(organizationId));

    const template = overdue
      ? emailTemplates.maintenanceOverdue
      : emailTemplates.maintenanceDue;
    const subject = renderTextTemplate(template.subject, {
      assetName: maintenance.asset.assetname,
    });
    const marker = reminderMarker(maintenance.id, maintenance.nextDueDate);

    for (const recipient of recipients) {
      const prefs = await getUserNotificationPrefs(recipient.userid);
      if (!prefs.emailMaintenanceDue) continue;

      if (
        await wasAlreadyQueued({
          recipient: recipient.email,
          type: "maintenance",
          subject,
          marker,
          // A little under a week for the weekly reminder, so that a daily
          // run starting minutes early does not wait for the eighth day.
          windowDays: overdue ? 6.5 : defaultDays,
        })
      ) {
        continue;
      }

      const html = renderTemplate(template.html, {
        userName: `${recipient.firstname} ${recipient.lastname}`,
        assetName: maintenance.asset.assetname,
        assetTag: maintenance.asset.assettag,
        maintenanceTitle: maintenance.title,
        maintenanceDescription: maintenance.description || "",
        dueDate: new Date(maintenance.nextDueDate).toLocaleDateString(
          undefined,
          {
            timeZone: "UTC",
          },
        ),
      });

      await queueEmail(
        recipient.userid,
        "maintenance",
        recipient.email,
        subject,
        withMarker(html, marker),
      );
      notified++;
    }
  }

  return notified;
}

/**
 * Check and notify about low stock consumables
 */
export async function checkLowStock(): Promise<number> {
  const allConsumables = await prisma.consumable.findMany({
    where: {
      minQuantity: { gt: 0 },
    },
    include: {
      consumableCategoryType: true,
    },
  });

  // Filter in JavaScript to find items where quantity <= minQuantity
  const lowStockItems = allConsumables.filter(
    (item) => item.quantity <= item.minQuantity,
  );

  // Resolve admins lazily per-org so each org only ever hears about its own stock.
  const getOrgAdmins = orgAdminResolver();

  let notified = 0;

  for (const item of lowStockItems) {
    const admins = await getOrgAdmins(item.organizationId ?? null);
    for (const admin of admins) {
      if (!admin.email) continue;

      const prefs = await getUserNotificationPrefs(admin.userid);
      if (!prefs.emailLowStock) continue;

      const template = emailTemplates.lowStockAlert;
      const html = renderTemplate(template.html, {
        consumableName: item.consumablename,
        currentQuantity: item.quantity.toString(),
        minQuantity: item.minQuantity.toString(),
      });

      const subject = renderTextTemplate(template.subject, {
        consumableName: item.consumablename,
      });

      // Remind again after a week while the item stays low; a stock change
      // (change_date moves) starts a fresh reminder.
      const marker = reminderMarker(
        item.consumableid,
        item.change_date ?? item.creation_date,
      );
      if (
        await wasAlreadyQueued({
          recipient: admin.email,
          type: "low_stock",
          subject,
          marker,
          windowDays: LOW_STOCK_REMINDER_DAYS,
        })
      ) {
        continue;
      }

      await queueEmail(
        admin.userid,
        "low_stock",
        admin.email,
        subject,
        withMarker(html, marker),
      );
      notified++;
    }
  }

  return notified;
}

/**
 * Check and notify about expiring warranties
 */
export async function checkExpiringWarranties(): Promise<number> {
  const defaultDays = 30;

  const now = new Date();
  const maxDate = new Date(now);
  maxDate.setDate(maxDate.getDate() + defaultDays);

  const expiringWarranties = await prisma.asset.findMany({
    where: {
      warrantyExpires: {
        gte: now,
        lte: maxDate,
      },
    },
  });

  // Resolve admins lazily per-org so warranty alerts stay within their tenant.
  const getOrgAdmins = orgAdminResolver();

  let notified = 0;

  for (const asset of expiringWarranties) {
    const daysRemaining = Math.ceil(
      (new Date(asset.warrantyExpires!).getTime() - now.getTime()) /
        (1000 * 60 * 60 * 24),
    );

    const admins = await getOrgAdmins(asset.organizationId ?? null);
    for (const admin of admins) {
      if (!admin.email) continue;

      const template = emailTemplates.warrantyExpiring;
      const html = renderTemplate(template.html, {
        assetName: asset.assetname,
        assetTag: asset.assettag,
        serialNumber: asset.serialnumber,
        warrantyExpires: new Date(asset.warrantyExpires!).toLocaleDateString(),
        daysRemaining: daysRemaining.toString(),
      });

      const subject = renderTextTemplate(template.subject, {
        assetName: asset.assetname,
      });

      const marker = reminderMarker(asset.assetid, asset.warrantyExpires!);
      if (
        await wasAlreadyQueued({
          recipient: admin.email,
          type: "warranty_expiry",
          subject,
          marker,
          windowDays: defaultDays,
        })
      ) {
        continue;
      }

      await queueEmail(
        admin.userid,
        "warranty_expiry",
        admin.email,
        subject,
        withMarker(html, marker),
      );
      notified++;
    }
  }

  return notified;
}

/**
 * Send ticket assignment notification to the assignee
 */
export async function notifyTicketAssigned(
  ticketTitle: string,
  ticketId: string,
  assigneeEmail: string,
  assigneeUserId: string,
  assigneeName: string,
): Promise<string[]> {
  const template = emailTemplates.ticketAssigned;
  const subject = renderTextTemplate(template.subject, { ticketTitle });
  const html = renderTemplate(template.html, {
    assigneeName,
    ticketTitle,
    priority: "Normal",
    descriptionPreview: "",
  });

  const id = await queueEmail(
    assigneeUserId,
    "ticket_assigned",
    assigneeEmail,
    subject,
    html,
  );
  return [id];
}

/**
 * Send notification when someone comments on a ticket
 */
export async function notifyTicketComment(
  ticketTitle: string,
  ticketId: string,
  recipientEmail: string,
  recipientUserId: string,
  recipientName: string,
  commenterName: string,
  commentText: string,
): Promise<string[]> {
  const template = emailTemplates.ticketComment;
  const subject = renderTextTemplate(template.subject, { ticketTitle });
  const html = renderTemplate(template.html, {
    recipientName,
    ticketTitle,
    commenterName,
    commentText,
  });

  const id = await queueEmail(
    recipientUserId,
    "ticket_comment",
    recipientEmail,
    subject,
    html,
  );
  return [id];
}

/**
 * Send notification when ticket status changes
 */
export async function notifyTicketStatusChanged(
  ticketTitle: string,
  ticketId: string,
  creatorEmail: string,
  creatorUserId: string,
  creatorName: string,
  oldStatus: string,
  newStatus: string,
): Promise<string[]> {
  const template = emailTemplates.ticketStatusChanged;
  const subject = renderTextTemplate(template.subject, { ticketTitle });
  const html = renderTemplate(template.html, {
    creatorName,
    ticketTitle,
    oldStatus,
    newStatus,
  });

  const id = await queueEmail(
    creatorUserId,
    "ticket_status_changed",
    creatorEmail,
    subject,
    html,
  );
  return [id];
}

/** Active user of one organisation with an email address, or null. */
async function getOrgUser(
  organizationId: string | null | undefined,
  userId: string,
): Promise<OrgRecipient | null> {
  if (!organizationId) return null;
  const user = await prisma.user.findFirst({
    where: {
      userid: userId,
      organizationId,
      isActive: true,
      email: { not: null },
    },
    select: { userid: true, email: true, firstname: true, lastname: true },
  });
  return user?.email ? { ...user, email: user.email } : null;
}

/**
 * Queue one mail per recipient, never one for the person who caused the event.
 * The body is rendered per recipient so the greeting carries their name.
 */
async function queueForRecipients(
  recipients: readonly OrgRecipient[],
  actorId: string | null | undefined,
  type: string,
  template: { subject: string; html: string },
  variables: Record<string, string | number>,
): Promise<string[]> {
  const subject = renderTextTemplate(template.subject, variables);
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const recipient of recipients) {
    if (recipient.userid === actorId || seen.has(recipient.userid)) continue;
    seen.add(recipient.userid);
    const html = renderTemplate(template.html, {
      ...variables,
      recipientName: `${recipient.firstname} ${recipient.lastname}`.trim(),
    });
    ids.push(
      await queueEmail(recipient.userid, type, recipient.email, subject, html),
    );
  }
  return ids;
}

const PREVIEW_LENGTH = 200;

function preview(text: string | null | undefined): string {
  if (!text) return "None";
  return text.length > PREVIEW_LENGTH
    ? `${text.slice(0, PREVIEW_LENGTH)}...`
    : text;
}

/** A new ticket reaches the admins of the organisation. */
export async function notifyTicketCreated(ticket: {
  title: string;
  description: string | null;
  priority: string;
  creatorId: string;
  creatorName: string;
  organizationId: string | null;
}): Promise<string[]> {
  const admins = await getOrgRecipients(ticket.organizationId, "admin");
  return queueForRecipients(
    admins,
    ticket.creatorId,
    "ticket_created",
    emailTemplates.ticketCreated,
    {
      ticketTitle: ticket.title,
      creatorName: ticket.creatorName,
      priority: ticket.priority,
      descriptionPreview: preview(ticket.description),
    },
  );
}

/**
 * A comment by the ticket's creator reaches the assignee, or the admins while
 * nobody is assigned.
 */
export async function notifyTicketCommentToStaff(comment: {
  ticketTitle: string;
  assigneeId: string | null;
  commenterId: string;
  commenterName: string;
  commentText: string;
  organizationId: string | null;
}): Promise<string[]> {
  const assignee = comment.assigneeId
    ? await getOrgUser(comment.organizationId, comment.assigneeId)
    : null;
  const recipients = assignee
    ? [assignee]
    : await getOrgRecipients(comment.organizationId, "admin");
  return queueForRecipients(
    recipients,
    comment.commenterId,
    "ticket_comment",
    emailTemplates.ticketCommentStaff,
    {
      ticketTitle: comment.ticketTitle,
      commenterName: comment.commenterName,
      commentText: comment.commentText,
    },
  );
}

/** A submitted purchase request reaches everyone who may approve it. */
export async function notifyProcurementSubmitted(request: {
  title: string;
  priority: string;
  itemCount: number;
  requesterId: string;
  requesterName: string;
  organizationId: string | null;
}): Promise<string[]> {
  const approvers = await getOrgRecipients(
    request.organizationId,
    "procurement:approve",
  );
  return queueForRecipients(
    approvers,
    request.requesterId,
    "procurement_submitted",
    emailTemplates.procurementSubmitted,
    {
      requestTitle: request.title,
      requesterName: request.requesterName,
      itemCount: request.itemCount,
      priority: request.priority,
    },
  );
}

/** The decision on a purchase request reaches the requester. */
export async function notifyProcurementDecision(decision: {
  title: string;
  status: "approved" | "rejected";
  note: string | null;
  requesterId: string;
  deciderId: string;
  deciderName: string;
  organizationId: string | null;
}): Promise<string[]> {
  const requester = await getOrgUser(
    decision.organizationId,
    decision.requesterId,
  );
  if (!requester) return [];
  return queueForRecipients(
    [requester],
    decision.deciderId,
    `procurement_${decision.status}`,
    emailTemplates.procurementDecision,
    {
      requestTitle: decision.title,
      decision: decision.status === "approved" ? "Approved" : "Rejected",
      deciderName: decision.deciderName,
      note: decision.note || "None",
    },
  );
}

const APPROVAL_LABELS: Record<string, string> = {
  reservation: "Reservation",
  asset_request: "Asset request",
  transfer: "Asset transfer",
};

function approvalLabel(entityType: string): string {
  return APPROVAL_LABELS[entityType] ?? "Request";
}

/** A new approval request reaches everyone who may approve reservations. */
export async function notifyApprovalRequested(approval: {
  entityType: string;
  note: string | null;
  requesterId: string;
  requesterName: string;
  organizationId: string | null;
}): Promise<string[]> {
  const approvers = await getOrgRecipients(
    approval.organizationId,
    "reservation:approve",
  );
  return queueForRecipients(
    approvers,
    approval.requesterId,
    "approval_requested",
    emailTemplates.approvalRequested,
    {
      entityLabel: approvalLabel(approval.entityType),
      requesterName: approval.requesterName,
      note: approval.note || "None",
    },
  );
}

/** The decision on an approval request reaches the requester. */
export async function notifyApprovalDecision(decision: {
  entityType: string;
  status: "approved" | "rejected";
  note: string | null;
  requesterId: string;
  deciderId: string;
  deciderName: string;
  organizationId: string | null;
}): Promise<string[]> {
  const requester = await getOrgUser(
    decision.organizationId,
    decision.requesterId,
  );
  if (!requester) return [];
  return queueForRecipients(
    [requester],
    decision.deciderId,
    `approval_${decision.status}`,
    emailTemplates.approvalDecision,
    {
      entityLabel: approvalLabel(decision.entityType),
      decision: decision.status === "approved" ? "Approved" : "Rejected",
      deciderName: decision.deciderName,
      note: decision.note || "None",
    },
  );
}

/**
 * Tell a user an asset was handed to them or taken back. Call it after the
 * check-out / check-in transaction has committed. Nothing is sent to the person
 * who did it, to users of another organisation or to deactivated users.
 */
export async function notifyAssetHandOver(handOver: {
  kind: "assigned" | "unassigned";
  assetId: string;
  userId: string;
  actorId: string | null;
  organizationId: string | null;
}): Promise<string[]> {
  if (handOver.userId === handOver.actorId) return [];
  const user = await getOrgUser(handOver.organizationId, handOver.userId);
  if (!user) return [];
  const asset = await prisma.asset.findFirst({
    where: {
      assetid: handOver.assetId,
      organizationId: handOver.organizationId,
    },
    select: { assetname: true, assettag: true, serialnumber: true },
  });
  if (!asset) return [];

  const data = {
    assetId: handOver.assetId,
    assetName: asset.assetname,
    assetTag: asset.assettag,
    serialNumber: asset.serialnumber,
  };
  const target = {
    userId: user.userid,
    userName: `${user.firstname} ${user.lastname}`.trim(),
    userEmail: user.email,
  };
  return handOver.kind === "assigned"
    ? notifyAssetAssignment(data, target)
    : notifyAssetUnassignment(data, target);
}

/** What the notification_preferences columns default to. */
const DEFAULT_NOTIFICATION_PREFS = {
  emailAssignments: true,
  emailUnassignments: true,
  emailLicenseExpiry: true,
  emailMaintenanceDue: true,
  emailLowStock: true,
  licenseExpiryDays: 30,
  maintenanceReminderDays: 7,
  lowStockThreshold: 10,
};

/**
 * Get user notification preferences. A user who never saved any gets the
 * column defaults; an explicit "off" in a saved row still wins.
 */
async function getUserNotificationPrefs(userId: string) {
  const saved = await prisma.notification_preferences.findUnique({
    where: { userId },
  });
  return saved ?? DEFAULT_NOTIFICATION_PREFS;
}

/** Longer than the job may run; the lock goes with the transaction. */
const CHECK_LOCK_TIMEOUT_MS = 5 * 60 * 1000;

/**
 * Run all notification checks (to be called by a cron job or scheduled task).
 * One run at a time: each check looks whether a reminder is queued and then
 * queues it, so a run that overlaps another leaves the checks to it.
 */
export async function runNotificationChecks(): Promise<{
  licenses: number;
  maintenance: number;
  lowStock: number;
  warranties: number;
}> {
  return prisma.$transaction(
    async (tx) => {
      const [{ locked }] = await tx.$queryRaw<{ locked: boolean }[]>`
        SELECT pg_try_advisory_xact_lock(hashtext('notification-checks')) AS locked`;
      if (!locked) {
        return { licenses: 0, maintenance: 0, lowStock: 0, warranties: 0 };
      }

      const [licenses, maintenance, lowStock, warranties] = await Promise.all([
        checkExpiringLicenses(),
        checkMaintenanceDue(),
        checkLowStock(),
        checkExpiringWarranties(),
      ]);

      return { licenses, maintenance, lowStock, warranties };
    },
    { timeout: CHECK_LOCK_TIMEOUT_MS },
  );
}
