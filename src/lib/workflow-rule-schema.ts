import { z } from "zod";
import { automationActionsInput } from "@/lib/automation-actions";

/**
 * The stored shape of an automation rule. `conditions` and `actions` are saved
 * as JSON text; the engine reads them back as these lists. The actions have
 * their schemas in automation-actions.ts.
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

export type WorkflowCondition = z.infer<typeof workflowConditionSchema>;

const conditionsListSchema = z.array(workflowConditionSchema, {
  error:
    "conditions must be a list of { field, operator, value } objects (an empty list matches every record)",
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
  automationActionsInput,
);

export type ParsedConditions =
  { ok: true; conditions: WorkflowCondition[] } | { ok: false; reason: string };

/**
 * Read the stored conditions. An empty column, or the empty object older rules
 * hold, means no conditions.
 */
export function parseStoredConditions(value: string | null): ParsedConditions {
  const parsed = conditionsListSchema.safeParse(
    parseIfJsonText(!value || value === "{}" ? "[]" : value),
  );
  return parsed.success
    ? { ok: true, conditions: parsed.data }
    : { ok: false, reason: "The rule's conditions cannot be read." };
}
