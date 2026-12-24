import { z } from "zod";

/**
 * The stored shape of an automation rule. `conditions` and `actions` are saved
 * as JSON text; the engine reads them back as these lists. Both the API (on
 * save) and the engine (on load) use the same schemas so they cannot drift.
 */
export const workflowConditionSchema = z.object({
  field: z.string().min(1, "Condition field is required"),
  operator: z.enum([
    "equals",
    "not_equals",
    "contains",
    "greater_than",
    "less_than",
    "in",
  ]),
  value: z.unknown(),
});

export const workflowActionSchema = z.object({
  type: z.enum([
    "send_email",
    "send_notification",
    "trigger_webhook",
    "update_status",
    "create_ticket",
  ]),
  config: z.record(z.string(), z.unknown()),
});

export type WorkflowCondition = z.infer<typeof workflowConditionSchema>;
export type WorkflowAction = z.infer<typeof workflowActionSchema>;

const conditionsListSchema = z.array(workflowConditionSchema, {
  error:
    "conditions must be a list of { field, operator, value } objects (an empty list matches every record)",
});

const ACTIONS_ERROR =
  "actions must be a list of { type, config } objects with a known action type";

const actionsListSchema = z.array(workflowActionSchema, {
  error: ACTIONS_ERROR,
});

const templateText = z.string("Must be text").optional();

/**
 * Stricter than the stored shape: the engine fills {{placeholders}} into these
 * keys, so a new rule may only hold text there.
 */
const newActionSchema = workflowActionSchema.extend({
  config: z.looseObject({
    to: templateText,
    subject: templateText,
    body: templateText,
    message: templateText,
    title: templateText,
    description: templateText,
  }),
});

/** JSON text is accepted and parsed; anything unparsable fails the list check. */
function parseIfJsonText(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

/** Request-body field: a list, or JSON text holding one. */
export const workflowConditionsField = z.preprocess(
  parseIfJsonText,
  conditionsListSchema,
);
export const workflowActionsField = z.preprocess(
  parseIfJsonText,
  z.array(newActionSchema, { error: ACTIONS_ERROR }),
);

export type ParsedWorkflowRule =
  | { ok: true; conditions: WorkflowCondition[]; actions: WorkflowAction[] }
  | { ok: false; reason: string };

/** Read a stored rule; an empty column means no conditions / no actions. */
export function parseStoredWorkflowRule(rule: {
  conditions: string | null;
  actions: string | null;
}): ParsedWorkflowRule {
  const conditions = conditionsListSchema.safeParse(
    parseIfJsonText(rule.conditions || "[]"),
  );
  if (!conditions.success) {
    return { ok: false, reason: conditions.error.issues[0].message };
  }
  const actions = actionsListSchema.safeParse(
    parseIfJsonText(rule.actions || "[]"),
  );
  if (!actions.success) {
    return { ok: false, reason: actions.error.issues[0].message };
  }
  return { ok: true, conditions: conditions.data, actions: actions.data };
}
