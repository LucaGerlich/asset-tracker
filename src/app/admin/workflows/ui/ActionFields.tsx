"use client";

import Link from "next/link";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  ACTION_LABELS,
  PLACEHOLDERS,
  actionFits,
  type ActionType,
  type AutomationTrigger,
} from "@/lib/automation-actions";
import { TICKET_PRIORITIES } from "@/lib/ticket-options";

export interface Option {
  value: string;
  label: string;
}

export interface ActionOptions {
  people: Option[];
  statuses: Option[];
  webhooks: Option[];
  /** The administrator using the form, the default creator of tickets. */
  currentUserId: string;
}

/** The chosen actions and what is typed into their fields. */
export type ActionDraft = Partial<Record<ActionType, Record<string, string>>>;

const ACTION_ORDER: ActionType[] = [
  "send_email",
  "send_notification",
  "create_ticket",
  "update_status",
  "trigger_webhook",
];

interface ActionFieldsProps {
  trigger: string;
  draft: ActionDraft;
  onChange: (draft: ActionDraft) => void;
  options: ActionOptions;
}

export function ActionFields({
  trigger,
  draft,
  onChange,
  options,
}: ActionFieldsProps) {
  const placeholders = PLACEHOLDERS[trigger as AutomationTrigger];

  function toggle(type: ActionType) {
    const { [type]: chosen, ...rest } = draft;
    if (chosen) return onChange(rest);
    const initial: Record<string, string> =
      type === "create_ticket"
        ? { createdBy: options.currentUserId, priority: "medium" }
        : {};
    onChange({ ...draft, [type]: initial });
  }

  function field(type: ActionType, key: string, label: string) {
    return {
      id: `action-${type}-${key}`,
      label,
      value: draft[type]?.[key] ?? "",
      set: (value: string) =>
        onChange({ ...draft, [type]: { ...draft[type], [key]: value } }),
    };
  }

  const textField = (
    f: ReturnType<typeof field>,
    multiline = false,
    hint?: string,
  ) => {
    const Control = multiline ? Textarea : Input;
    return (
      <div className="space-y-2">
        <Label htmlFor={f.id}>{f.label}</Label>
        <Control
          id={f.id}
          value={f.value}
          onChange={(e) => f.set(e.target.value)}
          placeholder={hint}
          {...(multiline && { rows: 3 })}
        />
      </div>
    );
  };

  const choice = (
    f: ReturnType<typeof field>,
    items: readonly Option[],
    empty: string,
  ) => (
    <div className="space-y-2">
      <Label htmlFor={f.id}>{f.label}</Label>
      <Select value={f.value} onValueChange={f.set}>
        <SelectTrigger id={f.id}>
          <SelectValue placeholder={empty} />
        </SelectTrigger>
        <SelectContent>
          {items.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );

  function fields(type: ActionType) {
    switch (type) {
      case "send_email":
        return (
          <>
            {textField(
              field(type, "to", "Recipients (comma-separated emails)"),
              false,
              "admin@example.com, ops@example.com",
            )}
            {textField(field(type, "subject", "Subject"))}
            {textField(field(type, "body", "Text"), true)}
          </>
        );
      case "send_notification":
        return (
          <>
            {choice(
              field(type, "userId", "Person"),
              options.people,
              "Select a person...",
            )}
            {textField(field(type, "message", "Text"), true)}
          </>
        );
      case "create_ticket":
        return (
          <>
            {textField(field(type, "title", "Title"))}
            {textField(field(type, "description", "Text"), true)}
            {choice(
              field(type, "priority", "Priority"),
              TICKET_PRIORITIES,
              "Select a priority...",
            )}
            {choice(
              field(type, "createdBy", "Created for"),
              options.people,
              "Select a person...",
            )}
          </>
        );
      case "update_status":
        return choice(
          field(type, "statusId", "New status"),
          options.statuses,
          "Select a status...",
        );
      case "trigger_webhook":
        return options.webhooks.length === 0 ? (
          <p className="text-muted-foreground text-xs">
            No webhooks yet. Add one under{" "}
            <Link href="/admin/settings?tab=webhooks" className="underline">
              Admin Settings &gt; Webhooks
            </Link>
            .
          </p>
        ) : (
          choice(
            field(type, "webhookId", "Webhook"),
            options.webhooks,
            "Select a webhook...",
          )
        );
    }
  }

  return (
    <div className="space-y-4">
      <Label className="text-base">Actions</Label>
      <p className="text-muted-foreground text-xs">
        {placeholders
          ? "Select one or more actions to execute when this rule triggers."
          : "Choose a trigger to see the actions that fit it."}
      </p>
      {placeholders && (
        <p className="text-muted-foreground text-xs break-words">
          Placeholders for subjects, titles and texts:{" "}
          {placeholders.map((name) => `{{${name}}}`).join(" ")}
        </p>
      )}

      {placeholders &&
        ACTION_ORDER.filter((type) => actionFits(type, trigger)).map((type) => (
          <div key={type}>
            <div className="flex items-center gap-2">
              <Checkbox
                id={`action-${type}`}
                checked={Boolean(draft[type])}
                onCheckedChange={() => toggle(type)}
              />
              <Label
                htmlFor={`action-${type}`}
                className="cursor-pointer text-sm font-normal"
              >
                {ACTION_LABELS[type]}
              </Label>
            </div>
            {draft[type] && (
              <div className="mt-2 ml-6 space-y-3">{fields(type)}</div>
            )}
          </div>
        ))}
    </div>
  );
}
