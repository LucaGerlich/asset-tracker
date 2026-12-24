/**
 * What an automation rule can do: one schema per action type, shared by the
 * form, the API and the engine, so that what can be saved is what runs.
 * Imported by client code; keep it free of server imports.
 */

import { z } from "zod";
import { TICKET_PRIORITIES } from "@/lib/ticket-options";

export const AUTOMATION_TRIGGERS = [
  { value: "warranty_expiring", label: "Warranty Expiring" },
  { value: "maintenance_due", label: "Maintenance Due" },
  { value: "asset_status_change", label: "Asset Status Change" },
  { value: "license_expiring", label: "License Expiring" },
  { value: "stock_low", label: "Stock Low" },
] as const;

export type AutomationTrigger = (typeof AUTOMATION_TRIGGERS)[number]["value"];

export const ACTION_LABELS = {
  send_email: "Send Email",
  send_notification: "Send Notification",
  create_ticket: "Create Ticket",
  update_status: "Update Status",
  trigger_webhook: "Webhook",
} as const;

export type ActionType = keyof typeof ACTION_LABELS;

const ASSET_TRIGGERS: readonly string[] = [
  "warranty_expiring",
  "maintenance_due",
  "asset_status_change",
];

/** A status change needs an asset; everything else works for every trigger. */
export function actionFits(type: ActionType, trigger: string): boolean {
  return type !== "update_status" || ASSET_TRIGGERS.includes(trigger);
}

/** The {{placeholders}} the engine fills for each trigger. */
export const PLACEHOLDERS: Record<AutomationTrigger, readonly string[]> = {
  warranty_expiring: ["assetName", "assetTag", "warrantyExpires", "assetId"],
  maintenance_due: [
    "maintenanceTitle",
    "assetName",
    "nextDueDate",
    "assetId",
    "maintenanceId",
  ],
  asset_status_change: [
    "assetName",
    "assetTag",
    "oldStatus",
    "newStatus",
    "assetId",
  ],
  license_expiring: [
    "licenseName",
    "licenseKey",
    "expirationDate",
    "licenseId",
  ],
  stock_low: ["consumableName", "quantity", "minQuantity", "consumableId"],
};

export function parseRecipients(value: string): string[] {
  return value
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
}

const MAX_RECIPIENTS = 20;
const emailSchema = z.string().email();

const text = (missing: string, max: number) =>
  z
    .string(missing)
    .trim()
    .min(1, missing)
    .max(max, `Use at most ${max} characters.`);

const recipients = text("Enter at least one recipient.", 2000).superRefine(
  (value, ctx) => {
    const list = parseRecipients(value);
    const invalid = list.find((r) => !emailSchema.safeParse(r).success);
    const message =
      list.length === 0
        ? "Enter at least one recipient."
        : list.length > MAX_RECIPIENTS
          ? `Use at most ${MAX_RECIPIENTS} recipients.`
          : invalid
            ? `${invalid} is not an email address.`
            : null;
    if (message) ctx.addIssue({ code: "custom", message });
  },
);

const priority = z.enum(TICKET_PRIORITIES.map((p) => p.value)).catch("medium");

const CHOOSE_CREATOR = "Choose who the ticket is created for.";

const action = <T extends ActionType, C extends z.ZodType>(
  type: T,
  config: C,
) => z.object({ type: z.literal(type), config });

const ticketConfig = z.object({
  title: text("Enter a title.", 255),
  description: z.string("Enter a text.").max(5000).default(""),
  priority,
  createdBy: z.guid(CHOOSE_CREATOR),
});

const actionSchemas = {
  send_email: action(
    "send_email",
    z.object({
      to: recipients,
      subject: text("Enter a subject.", 200),
      body: text("Enter a text.", 5000),
    }),
  ),
  send_notification: action(
    "send_notification",
    z.object({
      userId: z.guid("Choose a person."),
      message: text("Enter a text.", 5000),
    }),
  ),
  update_status: action(
    "update_status",
    z.object({
      statusId: z.guid("Choose a status."),
      // Set through the API only: a fixed asset instead of the trigger's.
      assetId: z.guid("Choose an asset.").optional(),
    }),
  ),
  create_ticket: action("create_ticket", ticketConfig),
  trigger_webhook: action(
    "trigger_webhook",
    z.object({ webhookId: z.guid("Choose a webhook.") }),
  ),
};

export type AutomationAction = z.infer<
  (typeof actionSchemas)[keyof typeof actionSchemas]
>;

const UNKNOWN_TYPE = "The rule has an action of an unknown type.";

/** The actions of a request body; a ticket's creator may still be left out. */
export const automationActionsInput = z
  .array(
    z.discriminatedUnion(
      "type",
      [
        actionSchemas.send_email,
        actionSchemas.send_notification,
        actionSchemas.update_status,
        action("create_ticket", ticketConfig.partial({ createdBy: true })),
        actionSchemas.trigger_webhook,
      ],
      "Every action needs a known type and a config.",
    ),
    "actions must be a list of { type, config } objects",
  )
  .min(1, "Choose at least one action.")
  .max(20, "Use at most 20 actions.");

export type AutomationActionInput = z.infer<
  typeof automationActionsInput
>[number];

export type ParsedActions =
  { ok: true; actions: AutomationAction[] } | { ok: false; reason: string };

function parseJson(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

/**
 * Read the actions of a rule, as a list or as the stored JSON text, and say in
 * one sentence why they cannot run when they are incomplete.
 */
export function parseAutomationActions(
  trigger: string,
  value: unknown,
): ParsedActions {
  const list = parseJson(value || "[]");
  if (!Array.isArray(list)) {
    return { ok: false, reason: "The rule's actions cannot be read." };
  }
  if (list.length === 0) {
    return { ok: false, reason: "The rule has no actions." };
  }

  const actions: AutomationAction[] = [];
  for (const item of list) {
    const type: unknown = (item as { type?: unknown } | null)?.type;
    if (typeof type !== "string" || !Object.hasOwn(actionSchemas, type)) {
      return { ok: false, reason: UNKNOWN_TYPE };
    }
    const known = type as ActionType;
    const label = ACTION_LABELS[known];
    if (!actionFits(known, trigger)) {
      return {
        ok: false,
        reason: `${label} needs an asset, which this trigger does not have.`,
      };
    }
    const parsed = actionSchemas[known].safeParse({
      type,
      config: (item as { config?: unknown }).config ?? {},
    });
    if (!parsed.success) {
      return {
        ok: false,
        reason: `${label}: ${parsed.error.issues[0].message}`,
      };
    }
    actions.push(parsed.data);
  }
  return { ok: true, actions };
}

/**
 * The actions as the form edits them: a list, because a rule may hold several
 * of one type.
 */
export type ActionDraft = {
  type: ActionType;
  config: Record<string, string>;
}[];

export function draftFromStored(stored: string): ActionDraft {
  const list = parseJson(stored);
  if (!Array.isArray(list)) return [];
  return list
    .filter((item) => Object.hasOwn(ACTION_LABELS, item?.type))
    .map((item) => ({
      type: item.type,
      config: Object.fromEntries(
        Object.entries(item.config ?? {}).filter(
          (entry): entry is [string, string] => typeof entry[1] === "string",
        ),
      ),
    }));
}

/** What is saved: the actions of the draft that fit the trigger. */
export function actionsFromDraft(draft: ActionDraft, trigger: string) {
  return draft.filter((action) => actionFits(action.type, trigger));
}
