"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";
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
  type ActionDraft,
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
    if (draft.some((action) => action.type === type)) {
      return onChange(draft.filter((action) => action.type !== type));
    }
    const config: Record<string, string> =
      type === "create_ticket"
        ? { createdBy: options.currentUserId, priority: "medium" }
        : {};
    onChange([...draft, { type, config }]);
  }

  /** One field of the action at this place in the draft. */
  function field(index: number, key: string, label: string) {
    const { type, config } = draft[index];
    return {
      id: `action-${index}-${key}`,
      label,
      value: config[key] ?? "",
      set: (value: string) =>
        onChange(
          draft.map((action, i) =>
            i === index
              ? { type, config: { ...config, [key]: value } }
              : action,
          ),
        ),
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

  function fields(type: ActionType, index: number) {
    switch (type) {
      case "send_email":
        return (
          <>
            {textField(
              field(index, "to", "Recipients (comma-separated emails)"),
              false,
              "admin@example.com, ops@example.com",
            )}
            {textField(field(index, "subject", "Subject"))}
            {textField(field(index, "body", "Text"), true)}
          </>
        );
      case "send_notification":
        return (
          <>
            {choice(
              field(index, "userId", "Person"),
              options.people,
              "Select a person...",
            )}
            {textField(field(index, "message", "Text"), true)}
          </>
        );
      case "create_ticket":
        return (
          <>
            {textField(field(index, "title", "Title"))}
            {textField(field(index, "description", "Text"), true)}
            {choice(
              field(index, "priority", "Priority"),
              TICKET_PRIORITIES,
              "Select a priority...",
            )}
            {choice(
              field(index, "createdBy", "Created for"),
              options.people,
              "Select a person...",
            )}
          </>
        );
      case "update_status":
        return choice(
          field(index, "statusId", "New status"),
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
            field(index, "webhookId", "Webhook"),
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
        ACTION_ORDER.filter((type) => actionFits(type, trigger)).map((type) => {
          const chosen = draft.flatMap((action, index) =>
            action.type === type ? [index] : [],
          );
          return (
            <div key={type}>
              <div className="flex items-center gap-2">
                <Checkbox
                  id={`action-${type}`}
                  checked={chosen.length > 0}
                  onCheckedChange={() => toggle(type)}
                />
                <Label
                  htmlFor={`action-${type}`}
                  className="cursor-pointer text-sm font-normal"
                >
                  {ACTION_LABELS[type]}
                </Label>
              </div>
              {chosen.map((index, position) => (
                <div key={index} className="mt-2 ml-6 space-y-3">
                  {chosen.length > 1 && (
                    <div className="flex items-center justify-between">
                      <p className="text-sm font-medium">
                        {ACTION_LABELS[type]} {position + 1}
                      </p>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          onChange(draft.filter((_, i) => i !== index))
                        }
                      >
                        Remove
                      </Button>
                    </div>
                  )}
                  {fields(type, index)}
                </div>
              ))}
            </div>
          );
        })}
    </div>
  );
}
