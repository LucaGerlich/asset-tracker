/**
 * Carries out one action of an automation rule. Every record an action names is
 * looked up inside the rule's organization at the time it runs.
 */

import { escapeHtml } from "@/lib/html-escape";
import {
  parseRecipients,
  type AutomationAction,
} from "@/lib/automation-actions";
import { lockItem } from "@/lib/item-lock";
import { isStatusChangeAllowed } from "@/lib/status-transitions";
import {
  createAuditLog,
  createAuditLogWithDiff,
  AUDIT_ACTIONS,
  AUDIT_ENTITIES,
} from "@/lib/audit-log";
import { invalidateCacheByPrefix } from "@/lib/cache";
import prisma from "@/lib/prisma";
import { notifyEvent, queueEmail } from "@/lib/email";
import { notifyTicketCreated } from "@/lib/notifications";
import { sendToWebhook, triggerWebhook } from "@/lib/webhooks";
import { logger } from "@/lib/logger";

/** A failure whose message is a sentence an administrator may read. */
export class ActionError extends Error {}

export const ACTION_NOT_ALLOWED_MESSAGE =
  "Action not allowed for this organization";

export interface ActionContext {
  rule: { id: string; name: string };
  trigger: string;
  data: Record<string, unknown>;
  organizationId: string;
  /** A later run tries again, so a webhook is not retried on its own. */
  repeatable: boolean;
}

/**
 * The reason only goes to the server log; the message that ends up in the run
 * result stays generic so it cannot confirm that a record exists in another
 * organization.
 */
function notAllowed(reason: string): ActionError {
  logger.warn("Workflow action rejected", { reason });
  return new ActionError(ACTION_NOT_ALLOWED_MESSAGE);
}

/** Fill {{variable}} placeholders with the values of the trigger. */
function resolveTemplate(
  template: string,
  data: Record<string, unknown>,
): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_, key) => {
    const value = Object.hasOwn(data, key) ? data[key] : undefined;
    return value !== undefined && value !== null ? String(value) : "";
  });
}

/** The written text as a mail body: nothing in it counts as markup. */
function mailBody(template: string, data: Record<string, unknown>): string {
  return escapeHtml(resolveTemplate(template, data)).replace(/\r?\n/g, "<br>");
}

const oneLine = (value: string) => value.replace(/\s+/g, " ").trim();

async function requireMember(userId: string, organizationId: string) {
  const user = await prisma.user.findFirst({
    where: { userid: userId, organizationId },
    select: {
      userid: true,
      email: true,
      isActive: true,
      firstname: true,
      lastname: true,
    },
  });
  if (!user) throw notAllowed("user is not a member of the organization");
  if (user.isActive === false) {
    throw new ActionError("The chosen person is deactivated.");
  }
  return user;
}

async function changeStatus(
  config: { statusId: string; assetId?: string },
  context: ActionContext,
): Promise<boolean> {
  const { organizationId, data } = context;
  const assetId = config.assetId ?? String(data.assetId ?? "");
  const { statusId } = config;
  if (!assetId) throw new ActionError("This trigger names no asset.");

  const [asset, status] = await Promise.all([
    prisma.asset.findFirst({ where: { assetid: assetId, organizationId } }),
    prisma.statusType.findFirst({
      where: { statustypeid: statusId, organizationId },
    }),
  ]);
  if (!asset || !status) {
    throw notAllowed("asset or status is not part of the organization");
  }

  // The asset is held while the rule is checked, so the status cannot change
  // between the check and the write.
  const changed = await prisma.$transaction(async (tx) => {
    await lockItem(tx, "asset", assetId, organizationId);
    const held = await tx.asset.findFirst({
      where: { assetid: assetId, organizationId },
      select: { statustypeid: true },
    });
    if (held?.statustypeid === statusId) return null;
    if (
      !held ||
      !(await isStatusChangeAllowed(
        tx,
        organizationId,
        held.statustypeid,
        statusId,
      ))
    ) {
      throw new ActionError("The status workflow does not allow this change.");
    }
    // A change made by a rule starts no rules, or two rules could undo each
    // other for ever. The database trigger reads this setting.
    await tx.$executeRaw`SELECT set_config('app.skip_status_events', 'on', true)`;
    await tx.asset.updateMany({
      where: { assetid: assetId, organizationId },
      data: { statustypeid: statusId, change_date: new Date() },
    });
    return { from: held.statustypeid };
  });
  if (!changed) return false;

  invalidateCacheByPrefix("assets_all").catch(() => {});
  invalidateCacheByPrefix("asset_status_distribution").catch(() => {});
  const names = await prisma.statusType.findMany({
    where: {
      statustypeid: { in: [changed.from ?? statusId, statusId] },
      organizationId,
    },
    select: { statustypeid: true, statustypename: true },
  });
  const nameOf = (id: string | null) =>
    names.find((s) => s.statustypeid === id)?.statustypename ?? null;
  // Written like the status dialog's entry, so it reads and undoes alike.
  await createAuditLogWithDiff({
    userId: null,
    system: { organizationId },
    action: AUDIT_ACTIONS.UPDATE,
    entity: AUDIT_ENTITIES.ASSET,
    entityId: assetId,
    before: { status: nameOf(changed.from) },
    after: { status: nameOf(statusId) },
    details: {
      automationRule: context.rule.name,
      // Kept beside the names, so the change can be undone.
      statusIds: { from: changed.from, to: statusId },
    },
  });
  await triggerWebhook(
    "asset.updated",
    { assetId, statusChanged: true, newStatus: statusId },
    organizationId,
  );
  return true;
}

/**
 * Returns whether something was done. Throws when the action failed or had to
 * be left out.
 */
export async function runAction(
  action: AutomationAction,
  context: ActionContext,
): Promise<boolean> {
  const { data, organizationId } = context;

  switch (action.type) {
    case "send_email": {
      // As long as the queue can hold, however long the placeholders turn out.
      const subject = oneLine(
        resolveTemplate(action.config.subject, data),
      ).slice(0, 255);
      const body = mailBody(action.config.body, data);
      for (const to of parseRecipients(action.config.to)) {
        await queueEmail(null, "workflow", to, subject, body, organizationId);
      }
      return true;
    }
    case "send_notification": {
      const user = await requireMember(action.config.userId, organizationId);
      if (!user.email) {
        throw new ActionError("The chosen person has no email address.");
      }
      await queueEmail(
        user.userid,
        "workflow_notification",
        user.email,
        "Workflow Notification",
        mailBody(action.config.message, data),
      );
      return true;
    }
    case "trigger_webhook": {
      const webhook = await prisma.webhook.findFirst({
        where: { id: action.config.webhookId, organizationId },
      });
      if (!webhook) throw notAllowed("webhook is not part of the organization");
      if (!webhook.isActive) {
        throw new ActionError("The webhook is switched off.");
      }
      const delivered = await sendToWebhook(
        context.repeatable ? { ...webhook, retryAttempts: 1 } : webhook,
        { rule: context.rule.name, trigger: context.trigger, ...data },
        organizationId,
      );
      if (!delivered) {
        throw new ActionError(
          "The webhook delivery failed. Its delivery log has the details.",
        );
      }
      return true;
    }
    case "update_status":
      return changeStatus(action.config, context);
    case "create_ticket": {
      // Tickets carry no organization column, so the creator is what ties the
      // ticket to a tenant.
      const creator = await requireMember(
        action.config.createdBy,
        organizationId,
      );
      const title = oneLine(resolveTemplate(action.config.title, data)).slice(
        0,
        255,
      );
      const description = resolveTemplate(action.config.description, data);
      const { priority } = action.config;
      const ticket = await prisma.tickets.create({
        data: {
          title,
          description,
          priority,
          status: "new",
          createdBy: creator.userid,
          updatedAt: new Date(),
        },
      });
      await createAuditLog({
        userId: null,
        system: { organizationId },
        action: AUDIT_ACTIONS.CREATE,
        entity: AUDIT_ENTITIES.TICKET,
        entityId: ticket.id,
        details: { title, automationRule: context.rule.name },
      });
      await notifyEvent("new ticket", () =>
        notifyTicketCreated({
          title,
          description,
          priority,
          creatorId: creator.userid,
          creatorName: `${creator.firstname} ${creator.lastname}`.trim(),
          organizationId,
        }),
      );
      return true;
    }
  }
}
