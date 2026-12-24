import { describe, it, expect } from "vitest";
import {
  actionFits,
  actionsFromDraft,
  draftFromStored,
  parseAutomationActions,
  parseRecipients,
  automationActionsInput,
} from "@/lib/automation-actions";

const ID = "33333333-3333-4333-8333-333333333333";

const complete = {
  send_email: { to: "a@example.com, b@example.com", subject: "S", body: "B" },
  send_notification: { userId: ID, message: "M" },
  update_status: { statusId: ID },
  create_ticket: {
    title: "T",
    description: "D",
    priority: "high",
    createdBy: ID,
  },
  trigger_webhook: { webhookId: ID },
};

const problem = (trigger: string, actions: unknown) => {
  const parsed = parseAutomationActions(trigger, actions);
  return parsed.ok === false ? parsed.reason : null;
};

describe("parseAutomationActions", () => {
  it.each(Object.entries(complete))("accepts a complete %s", (type, config) => {
    expect(problem("warranty_expiring", [{ type, config }])).toBeNull();
  });

  it.each([
    ["send_email", {}, "Send Email: Enter at least one recipient."],
    [
      "send_email",
      { to: "a@example.com, nobody", subject: "S", body: "B" },
      "Send Email: nobody is not an email address.",
    ],
    [
      "send_email",
      { to: "a@example.com", body: "B" },
      "Send Email: Enter a subject.",
    ],
    [
      "send_email",
      { to: "a@example.com", subject: "S" },
      "Send Email: Enter a text.",
    ],
    [
      "send_notification",
      { message: "M" },
      "Send Notification: Choose a person.",
    ],
    ["send_notification", { userId: ID }, "Send Notification: Enter a text."],
    ["update_status", {}, "Update Status: Choose a status."],
    ["create_ticket", { createdBy: ID }, "Create Ticket: Enter a title."],
    [
      "create_ticket",
      { title: "T" },
      "Create Ticket: Choose who the ticket is created for.",
    ],
    [
      "trigger_webhook",
      { event: "asset.updated" },
      "Webhook: Choose a webhook.",
    ],
  ])("says what an incomplete %s lacks", (type, config, reason) => {
    expect(problem("warranty_expiring", [{ type, config }])).toBe(reason);
  });

  it("reports a rule without actions and an unknown action", () => {
    expect(problem("stock_low", [])).toBe("The rule has no actions.");
    expect(problem("stock_low", [{ type: "format_disk", config: {} }])).toBe(
      "The rule has an action of an unknown type.",
    );
    expect(problem("stock_low", "not json")).toBe(
      "The rule's actions cannot be read.",
    );
  });

  it("offers a status change only for triggers that concern an asset", () => {
    expect(actionFits("update_status", "warranty_expiring")).toBe(true);
    expect(actionFits("update_status", "maintenance_due")).toBe(true);
    expect(actionFits("update_status", "asset_status_change")).toBe(true);
    expect(actionFits("update_status", "license_expiring")).toBe(false);
    expect(actionFits("update_status", "stock_low")).toBe(false);
    expect(actionFits("send_email", "stock_low")).toBe(true);
    expect(
      problem("stock_low", [
        { type: "update_status", config: { statusId: ID } },
      ]),
    ).toBe("Update Status needs an asset, which this trigger does not have.");
  });

  it("drops keys the action does not have", () => {
    const parsed = parseAutomationActions("stock_low", [
      {
        type: "trigger_webhook",
        config: { webhookId: ID, webhookUrl: "https://example.com" },
      },
    ]);
    expect(parsed).toEqual({
      ok: true,
      actions: [{ type: "trigger_webhook", config: { webhookId: ID } }],
    });
  });
});

describe("automationActionsInput", () => {
  it("lets the creator of a ticket be left out", () => {
    const parsed = automationActionsInput.safeParse([
      { type: "create_ticket", config: { title: "T" } },
    ]);
    expect(parsed.success).toBe(true);
  });
});

describe("parseRecipients", () => {
  it("splits at commas and ignores empty parts", () => {
    expect(parseRecipients(" a@x.de , b@x.de,")).toEqual(["a@x.de", "b@x.de"]);
  });
});

describe("the actions in the form", () => {
  const stored = [
    {
      type: "send_email",
      config: { to: "first@example.com", subject: "S", body: "B" },
    },
    { type: "trigger_webhook", config: { webhookId: ID } },
    {
      type: "send_email",
      config: { to: "second@example.com", subject: "S", body: "B" },
    },
  ];

  it("keeps every stored action in its order", () => {
    const draft = draftFromStored(JSON.stringify(stored));

    expect(actionsFromDraft(draft, "warranty_expiring")).toEqual(stored);
  });

  it("drops what does not fit the trigger", () => {
    const draft = draftFromStored(
      JSON.stringify([{ type: "update_status", config: { statusId: ID } }]),
    );

    expect(actionsFromDraft(draft, "stock_low")).toEqual([]);
  });

  it("is empty for actions that cannot be read", () => {
    expect(draftFromStored("not json")).toEqual([]);
    expect(draftFromStored('[{"type":"format_disk"}, null]')).toEqual([]);
  });
});
