/**
 * Workflow Execution Engine
 * Evaluates AutomationRule conditions and executes actions
 * based on triggers like warranty expiring, maintenance due, etc.
 *
 * Everything runs per organization: a rule only ever sees triggers raised for
 * its own organization, and its actions may only touch that organization's
 * data.
 */

import { createHash } from "node:crypto";
import {
  ACTION_LABELS,
  parseAutomationActions,
  type AutomationAction,
  type AutomationTrigger,
} from "@/lib/automation-actions";
import { ActionError, runAction } from "@/lib/automation-action-runner";
import prisma from "./prisma";
import { presentLicenceKey } from "./licence-key";
import { logger } from "@/lib/logger";
import {
  parseStoredConditions,
  type WorkflowCondition,
} from "@/lib/workflow-rule-schema";
import { allowsFeature } from "@/lib/entitlements-shared";
import { getCachedOrgAccess, type OrgAccessCache } from "@/lib/org-access";

/** The date as a person writes it, for placeholders. */
const day = (date: Date | null | undefined) => date?.toISOString().slice(0, 10);

/**
 * Get a nested value from an object using dot notation.
 * e.g. getNestedValue({ asset: { status: "active" } }, "asset.status") => "active"
 */
function getNestedValue(obj: Record<string, unknown>, path: string): unknown {
  const keys = path.split(".");
  let current: unknown = obj;
  for (const key of keys) {
    if (
      current === null ||
      current === undefined ||
      typeof current !== "object"
    ) {
      return undefined;
    }
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}

/**
 * Evaluate a single condition against data
 */
function evaluateCondition(
  condition: WorkflowCondition,
  data: Record<string, unknown>,
): boolean {
  const fieldValue = getNestedValue(data, condition.field);

  switch (condition.operator) {
    case "equals":
      return fieldValue === condition.value;
    case "not_equals":
      return fieldValue !== condition.value;
    case "contains":
      return String(fieldValue)
        .toLowerCase()
        .includes(String(condition.value).toLowerCase());
    case "greater_than":
      return Number(fieldValue) > Number(condition.value);
    case "less_than":
      return Number(fieldValue) < Number(condition.value);
    case "in":
      return (
        Array.isArray(condition.value) && condition.value.includes(fieldValue)
      );
    default:
      return false;
  }
}

/**
 * Evaluate all conditions (AND logic).
 * If no conditions are provided, the rule matches unconditionally.
 */
function evaluateConditions(
  conditions: WorkflowCondition[],
  data: Record<string, unknown>,
): boolean {
  if (conditions.length === 0) return true;
  return conditions.every((c) => evaluateCondition(c, data));
}

/** A record that has reached a due date; a rule acts on it once. */
export interface Occurrence {
  field: "assetId" | "maintenanceId" | "licenceId" | "consumableId";
  id: string;
  dueKey: string;
}

/**
 * Marks an action as done for this record and date before it runs, so that two
 * runs cannot both do it. The key holds the action's content: a changed action
 * acts again, an unchanged one does not, also after the rule was switched off
 * and on. Returns null when it is already marked, else how to release it.
 */
async function claimAction(
  ruleId: string,
  action: AutomationAction,
  { field, id, dueKey }: Occurrence,
): Promise<(() => Promise<unknown>) | null> {
  const config: Record<string, unknown> = action.config;
  const actionKey = createHash("sha256")
    .update(action.type)
    .update(JSON.stringify(config, Object.keys(config).sort()))
    .digest("hex");
  const mark = { ruleId, actionKey, recordId: id, dueKey };
  const { count } = await prisma.automationActionMark.createMany({
    data: [{ ...mark, [field]: id }],
    skipDuplicates: true,
  });
  if (count === 0) return null;
  return () => prisma.automationActionMark.deleteMany({ where: mark });
}

/** What one run over many records remembers. */
export interface WorkflowRun {
  accessCache: OrgAccessCache;
  warnedRuleIds: Set<string>;
  failedRuleIds: Set<string>;
}

export function newWorkflowRun(
  accessCache: OrgAccessCache = new Map(),
): WorkflowRun {
  return { accessCache, warnedRuleIds: new Set(), failedRuleIds: new Set() };
}

/**
 * Process a single workflow trigger with context data.
 * Finds the organization's active automation rules matching the trigger,
 * evaluates conditions, and executes actions for matching rules.
 *
 * Locked-out organizations and organizations without the workflow_automation
 * entitlement run no rules; both skips are silent because the engine runs once
 * per matching record. Pass a shared `run` when calling repeatedly. A rule with
 * incomplete actions does not run. A run is counted only when an action did
 * something; a failed one is kept on the rule as its last error.
 */
export async function processWorkflowTrigger(
  trigger: AutomationTrigger,
  data: Record<string, unknown>,
  organizationId: string,
  run: WorkflowRun = newWorkflowRun(),
  occurrence?: Occurrence,
): Promise<{ executed: number; errors: string[] }> {
  // Prisma drops an undefined filter, which would load every organization's rules.
  if (!organizationId) {
    const msg = "Workflow trigger requires an organization";
    logger.error("Workflow execution error", { error: msg, trigger });
    return { executed: 0, errors: [msg] };
  }

  const access = await getCachedOrgAccess(organizationId, run.accessCache);
  if (
    access.status === "locked_out" ||
    !allowsFeature(access.entitlements, "workflow_automation")
  ) {
    return { executed: 0, errors: [] };
  }

  const rules = await prisma.automationRule.findMany({
    where: { trigger, isActive: true, organizationId },
  });

  let executed = 0;
  const errors: string[] = [];

  for (const rule of rules) {
    const conditions = parseStoredConditions(rule.conditions);
    const actions = parseAutomationActions(trigger, rule.actions);
    const problem =
      conditions.ok === false
        ? conditions.reason
        : actions.ok === false
          ? actions.reason
          : null;
    // Reported once per run, so it cannot fill the log on every record.
    if (conditions.ok === false || actions.ok === false) {
      if (!run.warnedRuleIds.has(rule.id)) {
        run.warnedRuleIds.add(rule.id);
        logger.warn("Workflow rule skipped: it is incomplete", {
          ruleId: rule.id,
          trigger,
          reason: problem,
        });
      }
      continue;
    }

    if (!evaluateConditions(conditions.conditions, data)) continue;

    let acted = false;
    let failure: string | null = null;
    const fail = (label: string, error: unknown) => {
      // Only our own messages are meant for readers; the rest is logged.
      const message =
        error instanceof ActionError
          ? error.message
          : "The action failed. The server log has the details.";
      failure = `${label}: ${message}`;
      const msg = `Rule "${rule.name}" (${rule.id}): ${failure}`;
      errors.push(msg);
      logger.error("Workflow execution error", {
        error: msg,
        cause: error instanceof Error ? error.message : String(error),
      });
    };

    for (const action of actions.actions) {
      let release: (() => Promise<unknown>) | null = null;
      try {
        if (occurrence) {
          release = await claimAction(rule.id, action, occurrence);
          if (!release) continue;
        }
        const done = await runAction(action, {
          rule,
          trigger,
          data,
          organizationId,
          repeatable: Boolean(occurrence),
        });
        acted ||= done;
      } catch (error) {
        await release?.();
        fail(ACTION_LABELS[action.type], error);
      }
    }

    if (failure) run.failedRuleIds.add(rule.id);
    const clearsError = acted && !run.failedRuleIds.has(rule.id);
    if (acted || failure) {
      await prisma.automationRule.updateMany({
        where: { id: rule.id, organizationId },
        data: {
          ...(acted && { lastRunAt: new Date(), runCount: { increment: 1 } }),
          ...(failure && { lastError: failure }),
          ...(clearsError && { lastError: null }),
        },
      });
    }
    if (acted) executed++;
  }

  return { executed, errors };
}

/**
 * Run all scheduled workflow checks.
 * Called by the cron endpoint to evaluate time-based triggers.
 *
 * Every matching record is handed to the rules of the organization that owns
 * it. Records without an organization are skipped.
 */
export async function runScheduledWorkflows(): Promise<
  { trigger: string; executed: number; errors: string[] }[]
> {
  const results: { trigger: string; executed: number; errors: string[] }[] = [];
  const run = newWorkflowRun();
  let skippedWithoutOrganization = 0;

  const runForOrganization = async (
    trigger: AutomationTrigger,
    organizationId: string | null,
    data: Record<string, unknown>,
    occurrence: Occurrence,
  ): Promise<void> => {
    if (!organizationId) {
      skippedWithoutOrganization++;
      return;
    }
    const r = await processWorkflowTrigger(
      trigger,
      data,
      organizationId,
      run,
      occurrence,
    );
    results.push({ trigger, ...r });
  };

  // 1. Check warranty expiring (within next 30 days)
  const warrantyAssets = await prisma.asset.findMany({
    where: {
      warrantyExpires: {
        gte: new Date(),
        lte: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      },
    },
    select: {
      assetid: true,
      assetname: true,
      assettag: true,
      warrantyExpires: true,
      organizationId: true,
    },
  });
  for (const asset of warrantyAssets) {
    await runForOrganization(
      "warranty_expiring",
      asset.organizationId,
      {
        assetId: asset.assetid,
        assetName: asset.assetname,
        assetTag: asset.assettag,
        warrantyExpires: day(asset.warrantyExpires),
      },
      {
        field: "assetId",
        id: asset.assetid,
        dueKey: String(asset.warrantyExpires?.toISOString()),
      },
    );
  }

  // 2. Check maintenance due (within next 7 days)
  const dueMaintenance = await prisma.maintenance_schedules.findMany({
    where: {
      isActive: true,
      nextDueDate: {
        gte: new Date(),
        lte: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      },
    },
    select: {
      id: true,
      title: true,
      assetId: true,
      nextDueDate: true,
      // Schedules have no organization column; the asset carries it.
      asset: { select: { assetname: true, organizationId: true } },
    },
  });
  for (const m of dueMaintenance) {
    await runForOrganization(
      "maintenance_due",
      m.asset.organizationId,
      {
        maintenanceId: m.id,
        maintenanceTitle: m.title,
        assetId: m.assetId,
        assetName: m.asset.assetname,
        nextDueDate: day(m.nextDueDate),
      },
      {
        field: "maintenanceId",
        id: m.id,
        dueKey: m.nextDueDate.toISOString(),
      },
    );
  }

  // 3. Check expiring licenses (within next 30 days)
  const expiringLicenses = await prisma.licence.findMany({
    where: {
      expirationdate: {
        gte: new Date(),
        lte: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      },
    },
    select: {
      licenceid: true,
      licencekey: true,
      expirationdate: true,
      organizationId: true,
      licenceCategoryType: { select: { licencecategorytypename: true } },
    },
  });
  for (const lic of expiringLicenses) {
    await runForOrganization(
      "license_expiring",
      lic.organizationId,
      {
        licenseId: lic.licenceid,
        licenseName: lic.licenceCategoryType.licencecategorytypename,
        licenseKey: presentLicenceKey(lic.licencekey, false),
        expirationDate: day(lic.expirationdate),
      },
      {
        field: "licenceId",
        id: lic.licenceid,
        dueKey: String(lic.expirationdate?.toISOString()),
      },
    );
  }

  // 4. Check low stock consumables
  const allConsumables = await prisma.consumable.findMany({
    where: { minQuantity: { gt: 0 } },
    select: {
      consumableid: true,
      consumablename: true,
      quantity: true,
      minQuantity: true,
      organizationId: true,
    },
  });
  const lowStock = allConsumables.filter((c) => c.quantity <= c.minQuantity);
  for (const item of lowStock) {
    await runForOrganization(
      "stock_low",
      item.organizationId,
      {
        consumableId: item.consumableid,
        consumableName: item.consumablename,
        quantity: item.quantity,
        minQuantity: item.minQuantity,
      },
      {
        field: "consumableId",
        id: item.consumableid,
        dueKey: "low",
      },
    );
  }

  if (skippedWithoutOrganization > 0) {
    logger.warn("Workflow scan skipped records without an organization", {
      count: skippedWithoutOrganization,
    });
  }

  return results;
}
