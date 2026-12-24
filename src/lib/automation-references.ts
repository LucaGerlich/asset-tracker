/**
 * Whether the records an action names (person, status, webhook, asset) belong
 * to the organization. Asked when a rule is saved and when it is listed; the
 * engine asks again when it runs.
 */

import {
  ACTION_LABELS,
  parseAutomationActions,
  type AutomationAction,
  type AutomationActionInput,
} from "@/lib/automation-actions";
import prisma from "@/lib/prisma";
import { parseStoredConditions } from "@/lib/workflow-rule-schema";

async function isMissing(
  action: AutomationActionInput,
  organizationId: string,
): Promise<string | null> {
  const person = async (userid: string) => {
    const user = await prisma.user.findFirst({
      where: { userid, organizationId },
      select: { isActive: true },
    });
    return !user || user.isActive === false
      ? "the chosen person is not an active member of the organization."
      : null;
  };

  switch (action.type) {
    case "send_notification":
      return person(action.config.userId);
    case "create_ticket":
      return action.config.createdBy ? person(action.config.createdBy) : null;
    case "update_status": {
      const { statusId, assetId } = action.config;
      const status = await prisma.statusType.findFirst({
        where: { statustypeid: statusId, organizationId },
        select: { statustypeid: true },
      });
      if (!status) return "the chosen status does not exist.";
      if (!assetId) return null;
      const asset = await prisma.asset.findFirst({
        where: { assetid: assetId, organizationId },
        select: { assetid: true },
      });
      return asset ? null : "the chosen asset does not exist.";
    }
    case "trigger_webhook": {
      const webhook = await prisma.webhook.findFirst({
        where: { id: action.config.webhookId, organizationId },
        select: { id: true },
      });
      return webhook ? null : "the chosen webhook does not exist.";
    }
    default:
      return null;
  }
}

/** One sentence about the first missing record, or null. */
export async function findMissingActionReference(
  actions: AutomationActionInput[],
  organizationId: string,
): Promise<string | null> {
  for (const action of actions) {
    const missing = await isMissing(action, organizationId);
    if (missing) return `${ACTION_LABELS[action.type]}: ${missing}`;
  }
  return null;
}

/**
 * The actions of a rule as they are stored: a ticket without a chosen creator
 * gets the person who saves it, the actions have to fit the trigger and every
 * record they name has to belong to the organization.
 */
export async function prepareActions(
  trigger: string,
  actions: unknown[],
  organizationId: string,
  savingUserId: string,
): Promise<{ actions: AutomationAction[] } | { error: string }> {
  const withCreator = (actions as AutomationActionInput[]).map((action) =>
    action.type === "create_ticket" && !action.config.createdBy
      ? {
          ...action,
          config: { ...action.config, createdBy: savingUserId },
        }
      : action,
  );
  const parsed = parseAutomationActions(trigger, withCreator);
  if (parsed.ok === false) return { error: parsed.reason };
  const missing = await findMissingActionReference(
    parsed.actions,
    organizationId,
  );
  return missing ? { error: missing } : { actions: parsed.actions };
}

/**
 * What the list says about a stored rule, each in one sentence or null: why it
 * does not run at all, or why one of its actions is left out while the others
 * run.
 */
export async function findRuleProblem(
  rule: { trigger: string; conditions: string; actions: string },
  organizationId: string,
): Promise<{ problem: string | null; skippedAction: string | null }> {
  const blocked = (problem: string) => ({ problem, skippedAction: null });
  const conditions = parseStoredConditions(rule.conditions);
  if (conditions.ok === false) return blocked(conditions.reason);
  const actions = parseAutomationActions(rule.trigger, rule.actions);
  if (actions.ok === false) return blocked(actions.reason);
  return {
    problem: null,
    skippedAction: await findMissingActionReference(
      actions.actions,
      organizationId,
    ),
  };
}
