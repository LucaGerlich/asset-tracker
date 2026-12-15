"use client";

import { ListSkeleton } from "@/components/skeletons/ListSkeleton";
import { useState, useEffect, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Separator } from "@/components/ui/separator";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { toast } from "sonner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Plus, Edit, Trash2, Loader2, Zap } from "lucide-react";
import { featureUnavailableMessage } from "@/components/FeatureUnavailable";

interface AutomationRule {
  id: string;
  name: string;
  description: string | null;
  trigger: string;
  conditions: string;
  actions: string;
  isActive: boolean;
  lastRunAt: string | null;
  runCount: number;
  createdBy: string;
  creator: {
    userid: string;
    firstname: string;
    lastname: string;
  } | null;
  createdAt: string;
  updatedAt: string;
}

interface ConditionsState {
  daysBeforeExpiry?: number;
  daysBeforeDue?: number;
  fromStatus?: string;
  toStatus?: string;
  threshold?: number;
}

interface ActionConfig {
  type: string;
  recipients?: string;
  messageTemplate?: string;
  webhookUrl?: string;
}

const TRIGGER_OPTIONS = [
  { value: "warranty_expiring", label: "Warranty Expiring" },
  { value: "maintenance_due", label: "Maintenance Due" },
  { value: "asset_status_change", label: "Asset Status Change" },
  { value: "license_expiring", label: "License Expiring" },
  { value: "stock_low", label: "Stock Low" },
] as const;

const TRIGGER_BADGE_COLORS: Record<string, string> = {
  warranty_expiring: "bg-secondary text-secondary-foreground dot-amber",
  maintenance_due: "bg-secondary text-secondary-foreground dot-blue",
  asset_status_change: "bg-secondary text-secondary-foreground dot-purple",
  license_expiring: "bg-secondary text-secondary-foreground dot-red",
  stock_low: "bg-secondary text-secondary-foreground dot-amber",
};

const ACTION_TYPES = [
  { value: "send_email", label: "Send Email" },
  { value: "send_notification", label: "Send Notification" },
  { value: "create_ticket", label: "Create Ticket" },
  { value: "update_status", label: "Update Status" },
  { value: "webhook", label: "Webhook" },
] as const;

function getTriggerLabel(trigger: string): string {
  return (
    TRIGGER_OPTIONS.find((t) => t.value === trigger)?.label ??
    trigger.replace(/_/g, " ")
  );
}

function parseConditions(raw: string): ConditionsState {
  try {
    return JSON.parse(raw) as ConditionsState;
  } catch {
    return {};
  }
}

/** The form's action type for a stored action type. */
const FORM_ACTION_TYPE: Record<string, string> = {
  trigger_webhook: "webhook",
};

function parseActions(raw: string): ActionConfig[] {
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    // Stored actions are { type, config }; the form edits them flat.
    return parsed.flatMap((item): ActionConfig[] => {
      if (!item || typeof item !== "object" || typeof item.type !== "string") {
        return [];
      }
      const { type, config, ...flat } = item as ActionConfig & {
        config?: Record<string, unknown>;
      };
      return [
        {
          ...flat,
          ...(config as Partial<ActionConfig> | undefined),
          type: FORM_ACTION_TYPE[type] ?? type,
        },
      ];
    });
  } catch {
    return [];
  }
}

/** The { type, config } shape the API stores and the engine reads. */
function toStoredActions(actions: ActionConfig[]) {
  return actions.map(({ type, ...config }) => ({
    type: type === "webhook" ? "trigger_webhook" : type,
    config: {
      ...config,
      // The engine reads the recipient of an email from `to`.
      ...(type === "send_email" && config.recipients
        ? { to: config.recipients }
        : {}),
    },
  }));
}

interface WorkflowsPageClientProps {
  /** False when the organization lacks workflow_automation: rules stay listed, deactivatable and deletable. */
  canEdit: boolean;
}

export default function WorkflowsPageClient({
  canEdit,
}: WorkflowsPageClientProps) {
  const [rules, setRules] = useState<AutomationRule[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<AutomationRule | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const [formName, setFormName] = useState("");
  const [formDescription, setFormDescription] = useState("");
  const [formTrigger, setFormTrigger] = useState("");
  const [formConditions, setFormConditions] = useState<ConditionsState>({});
  const [formActions, setFormActions] = useState<ActionConfig[]>([]);
  const [formIsActive, setFormIsActive] = useState(true);

  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deletingRule, setDeletingRule] = useState<AutomationRule | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const [togglingId, setTogglingId] = useState<string | null>(null);

  const fetchRules = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/workflows");
      if (!res.ok) throw new Error("Failed to fetch automation rules");
      const data: AutomationRule[] = await res.json();
      setRules(data);
    } catch (err) {
      console.error("Failed to load automation rules", err);
      toast.error("Failed to load automation rules");
    }
  }, []);

  useEffect(() => {
    async function init() {
      setIsLoading(true);
      await fetchRules();
      setIsLoading(false);
    }
    init();
  }, [fetchRules]);

  function resetForm() {
    setFormName("");
    setFormDescription("");
    setFormTrigger("");
    setFormConditions({});
    setFormActions([]);
    setFormIsActive(true);
  }

  function openCreateDialog() {
    setEditingRule(null);
    resetForm();
    setDialogOpen(true);
  }

  function openEditDialog(rule: AutomationRule) {
    setEditingRule(rule);
    setFormName(rule.name);
    setFormDescription(rule.description || "");
    setFormTrigger(rule.trigger);
    setFormConditions(parseConditions(rule.conditions));
    setFormActions(parseActions(rule.actions));
    setFormIsActive(rule.isActive);
    setDialogOpen(true);
  }

  function openDeleteDialog(rule: AutomationRule) {
    setDeletingRule(rule);
    setDeleteDialogOpen(true);
  }

  function isActionSelected(actionType: string): boolean {
    return formActions.some((a) => a.type === actionType);
  }

  function toggleAction(actionType: string) {
    if (isActionSelected(actionType)) {
      setFormActions((prev) => prev.filter((a) => a.type !== actionType));
    } else {
      setFormActions((prev) => [...prev, { type: actionType }]);
    }
  }

  function updateActionConfig(actionType: string, key: string, value: string) {
    setFormActions((prev) =>
      prev.map((a) => (a.type === actionType ? { ...a, [key]: value } : a)),
    );
  }

  async function handleToggleActive(rule: AutomationRule) {
    setTogglingId(rule.id);
    try {
      const res = await fetch(`/api/admin/workflows/${rule.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive: !rule.isActive }),
      });

      if (!res.ok) {
        const err = await res.json();
        toast.error(
          typeof err.error === "string" ? err.error : "Failed to update rule",
        );
        return;
      }

      toast.success(rule.isActive ? "Rule deactivated" : "Rule activated");
      await fetchRules();
    } catch (err) {
      console.error("Failed to update rule", err);
      toast.error("Failed to update rule");
    } finally {
      setTogglingId(null);
    }
  }

  async function handleSave() {
    if (!formName.trim()) {
      toast.error("Rule name is required");
      return;
    }
    if (!formTrigger) {
      toast.error("Trigger is required");
      return;
    }

    setIsSaving(true);
    try {
      const isEditing = !!editingRule;
      const url = isEditing
        ? `/api/admin/workflows/${editingRule.id}`
        : "/api/admin/workflows";
      const method = isEditing ? "PUT" : "POST";

      const payload = {
        name: formName.trim(),
        description: formDescription.trim() || null,
        trigger: formTrigger,
        // The engine matches on { field, operator, value } conditions; the
        // threshold fields above are not part of that shape.
        conditions: [],
        actions: toStoredActions(formActions),
        ...(isEditing && { isActive: formIsActive }),
        ...(!isEditing && { isActive: formIsActive }),
      };

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const err = await res.json();
        toast.error(
          typeof err.error === "string" ? err.error : "Failed to save rule",
        );
        return;
      }

      toast.success(
        isEditing
          ? "Automation rule updated successfully"
          : "Automation rule created successfully",
      );
      setDialogOpen(false);
      await fetchRules();
    } catch (err) {
      console.error("Failed to save automation rule", err);
      toast.error("Failed to save automation rule");
    } finally {
      setIsSaving(false);
    }
  }

  async function handleDelete() {
    if (!deletingRule) return;

    setIsDeleting(true);
    try {
      const res = await fetch(`/api/admin/workflows/${deletingRule.id}`, {
        method: "DELETE",
      });

      if (!res.ok) {
        const err = await res.json();
        toast.error(
          typeof err.error === "string" ? err.error : "Failed to delete rule",
        );
        return;
      }

      toast.success("Automation rule deleted successfully");
      setDeleteDialogOpen(false);
      setDeletingRule(null);
      await fetchRules();
    } catch (err) {
      console.error("Failed to delete automation rule", err);
      toast.error("Failed to delete automation rule");
    } finally {
      setIsDeleting(false);
    }
  }

  function renderConditionsBuilder() {
    switch (formTrigger) {
      case "warranty_expiring":
        return (
          <div className="space-y-2">
            <Label htmlFor="cond-days">Days before expiry</Label>
            <Input
              id="cond-days"
              type="number"
              min={1}
              value={formConditions.daysBeforeExpiry ?? ""}
              onChange={(e) =>
                setFormConditions((prev) => ({
                  ...prev,
                  daysBeforeExpiry: parseInt(e.target.value) || undefined,
                }))
              }
              placeholder="e.g. 30"
            />
          </div>
        );

      case "maintenance_due":
        return (
          <div className="space-y-2">
            <Label htmlFor="cond-days-due">Days before due</Label>
            <Input
              id="cond-days-due"
              type="number"
              min={1}
              value={formConditions.daysBeforeDue ?? ""}
              onChange={(e) =>
                setFormConditions((prev) => ({
                  ...prev,
                  daysBeforeDue: parseInt(e.target.value) || undefined,
                }))
              }
              placeholder="e.g. 7"
            />
          </div>
        );

      case "asset_status_change":
        return (
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="cond-from">From status</Label>
              <Input
                id="cond-from"
                value={formConditions.fromStatus ?? ""}
                onChange={(e) =>
                  setFormConditions((prev) => ({
                    ...prev,
                    fromStatus: e.target.value,
                  }))
                }
                placeholder="e.g. Active"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="cond-to">To status</Label>
              <Input
                id="cond-to"
                value={formConditions.toStatus ?? ""}
                onChange={(e) =>
                  setFormConditions((prev) => ({
                    ...prev,
                    toStatus: e.target.value,
                  }))
                }
                placeholder="e.g. Retired"
              />
            </div>
          </div>
        );

      case "license_expiring":
        return (
          <div className="space-y-2">
            <Label htmlFor="cond-license-days">Days before expiry</Label>
            <Input
              id="cond-license-days"
              type="number"
              min={1}
              value={formConditions.daysBeforeExpiry ?? ""}
              onChange={(e) =>
                setFormConditions((prev) => ({
                  ...prev,
                  daysBeforeExpiry: parseInt(e.target.value) || undefined,
                }))
              }
              placeholder="e.g. 30"
            />
          </div>
        );

      case "stock_low":
        return (
          <div className="space-y-2">
            <Label htmlFor="cond-threshold">Threshold</Label>
            <Input
              id="cond-threshold"
              type="number"
              min={1}
              value={formConditions.threshold ?? ""}
              onChange={(e) =>
                setFormConditions((prev) => ({
                  ...prev,
                  threshold: parseInt(e.target.value) || undefined,
                }))
              }
              placeholder="e.g. 10"
            />
          </div>
        );

      default:
        return (
          <p className="text-muted-foreground text-sm">
            Select a trigger to configure conditions.
          </p>
        );
    }
  }

  function renderActionConfig(actionType: string) {
    const action = formActions.find((a) => a.type === actionType);
    if (!action) return null;

    switch (actionType) {
      case "send_email":
        return (
          <div className="mt-2 ml-6 space-y-2">
            <Label htmlFor={`action-${actionType}-recipients`}>
              Recipients (comma-separated emails)
            </Label>
            <Input
              id={`action-${actionType}-recipients`}
              value={action.recipients ?? ""}
              onChange={(e) =>
                updateActionConfig(actionType, "recipients", e.target.value)
              }
              placeholder="admin@example.com, ops@example.com"
            />
          </div>
        );

      case "send_notification":
        return (
          <div className="mt-2 ml-6 space-y-2">
            <Label htmlFor={`action-${actionType}-message`}>
              Message template
            </Label>
            <Textarea
              id={`action-${actionType}-message`}
              value={action.messageTemplate ?? ""}
              onChange={(e) =>
                updateActionConfig(
                  actionType,
                  "messageTemplate",
                  e.target.value,
                )
              }
              placeholder="Asset {{asset_name}} requires attention..."
              rows={3}
            />
          </div>
        );

      case "webhook":
        return (
          <div className="mt-2 ml-6 space-y-2">
            <Label htmlFor={`action-${actionType}-url`}>Webhook URL</Label>
            <Input
              id={`action-${actionType}-url`}
              value={action.webhookUrl ?? ""}
              onChange={(e) =>
                updateActionConfig(actionType, "webhookUrl", e.target.value)
              }
              placeholder="https://example.com/webhook"
            />
          </div>
        );

      default:
        return null;
    }
  }

  if (isLoading) {
    return <ListSkeleton rows={4} />;
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-title flex items-center gap-2">
            <Zap className="h-7 w-7" />
            Automation Rules
          </h1>
          <p className="text-muted-foreground mt-1 text-sm">
            Configure automated workflows triggered by asset events
          </p>
          {!canEdit && (
            <p className="text-muted-foreground mt-1 text-sm">
              {featureUnavailableMessage("workflow_automation")} Existing rules
              stay listed and can be deactivated or deleted.
            </p>
          )}
        </div>
        {canEdit && (
          <Button onClick={openCreateDialog}>
            <Plus className="mr-2 h-4 w-4" />
            Create Rule
          </Button>
        )}
      </div>

      <Separator />

      {/* Rules table */}
      {rules.length === 0 ? (
        <div className="text-muted-foreground py-12 text-center text-sm">
          {canEdit
            ? "No automation rules found. Create your first rule to get started."
            : "No automation rules found."}
        </div>
      ) : (
        <div className="shadow-border overflow-hidden rounded-lg">
          <Table>
            <TableHeader>
              <TableRow className="bg-muted/50">
                <TableHead>Name</TableHead>
                <TableHead>Trigger</TableHead>
                <TableHead className="text-center">Active</TableHead>
                <TableHead className="hidden md:table-cell">Last Run</TableHead>
                <TableHead className="hidden text-center sm:table-cell">
                  Run Count
                </TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rules.map((rule) => (
                <TableRow key={rule.id}>
                  <TableCell>
                    <div>
                      <span className="font-medium">{rule.name}</span>
                      {rule.description && (
                        <p className="text-muted-foreground mt-0.5 text-xs">
                          {rule.description}
                        </p>
                      )}
                    </div>
                  </TableCell>
                  <TableCell>
                    <Badge
                      variant="outline"
                      className={
                        TRIGGER_BADGE_COLORS[rule.trigger] ??
                        "bg-secondary text-secondary-foreground dot-gray"
                      }
                    >
                      {getTriggerLabel(rule.trigger)}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-center">
                    <Switch
                      checked={rule.isActive}
                      onCheckedChange={() => handleToggleActive(rule)}
                      disabled={
                        togglingId === rule.id || (!canEdit && !rule.isActive)
                      }
                    />
                  </TableCell>
                  <TableCell className="text-muted-foreground hidden md:table-cell">
                    {rule.lastRunAt
                      ? new Date(rule.lastRunAt).toLocaleString()
                      : "Never"}
                  </TableCell>
                  <TableCell className="hidden text-center tabular-nums sm:table-cell">
                    {rule.runCount}
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex items-center justify-end gap-1">
                      {canEdit && (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => openEditDialog(rule)}
                          title="Edit rule"
                        >
                          <Edit className="h-4 w-4" />
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => openDeleteDialog(rule)}
                        title="Delete rule"
                        className="text-destructive hover:text-destructive"
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {/* Create / Edit Dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {editingRule ? "Edit Automation Rule" : "Create Automation Rule"}
            </DialogTitle>
            <DialogDescription>
              {editingRule
                ? "Update the automation rule configuration."
                : "Configure a new automation rule with trigger, conditions, and actions."}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-6 py-2">
            {/* Name */}
            <div className="space-y-2">
              <Label htmlFor="rule-name">
                Name <span className="text-destructive">*</span>
              </Label>
              <Input
                id="rule-name"
                value={formName}
                onChange={(e) => setFormName(e.target.value)}
                placeholder="e.g. Warranty Expiry Alert"
              />
            </div>

            {/* Description */}
            <div className="space-y-2">
              <Label htmlFor="rule-description">Description</Label>
              <Textarea
                id="rule-description"
                value={formDescription}
                onChange={(e) => setFormDescription(e.target.value)}
                placeholder="Describe what this rule does..."
                rows={3}
              />
            </div>

            {/* Trigger */}
            <div className="space-y-2">
              <Label htmlFor="rule-trigger">
                Trigger <span className="text-destructive">*</span>
              </Label>
              <Select value={formTrigger} onValueChange={setFormTrigger}>
                <SelectTrigger id="rule-trigger">
                  <SelectValue placeholder="Select a trigger..." />
                </SelectTrigger>
                <SelectContent>
                  {TRIGGER_OPTIONS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Conditions */}
            {formTrigger && (
              <>
                <Separator />
                <div className="space-y-4">
                  <Label className="text-base">Conditions</Label>
                  {renderConditionsBuilder()}
                </div>
              </>
            )}

            <Separator />

            {/* Actions */}
            <div className="space-y-4">
              <Label className="text-base">Actions</Label>
              <p className="text-muted-foreground text-xs">
                Select one or more actions to execute when this rule triggers.
              </p>

              {ACTION_TYPES.map((actionType) => (
                <div key={actionType.value}>
                  <div className="flex items-center gap-2">
                    <Checkbox
                      id={`action-${actionType.value}`}
                      checked={isActionSelected(actionType.value)}
                      onCheckedChange={() => toggleAction(actionType.value)}
                    />
                    <Label
                      htmlFor={`action-${actionType.value}`}
                      className="cursor-pointer text-sm font-normal"
                    >
                      {actionType.label}
                    </Label>
                  </div>
                  {renderActionConfig(actionType.value)}
                </div>
              ))}
            </div>

            <Separator />

            {/* Active toggle */}
            <div className="flex items-center justify-between">
              <div className="space-y-0.5">
                <Label className="font-medium">Active</Label>
                <p className="text-muted-foreground text-xs">
                  Only active rules will be evaluated and executed
                </p>
              </div>
              <Switch
                checked={formIsActive}
                onCheckedChange={setFormIsActive}
              />
            </div>
          </div>

          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setDialogOpen(false)}
              disabled={isSaving}
            >
              Cancel
            </Button>
            <Button
              onClick={handleSave}
              disabled={isSaving || !formName.trim() || !formTrigger}
            >
              {isSaving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {editingRule ? "Save Changes" : "Create Rule"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation Dialog */}
      <Dialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete Automation Rule</DialogTitle>
            <DialogDescription>
              Are you sure you want to delete the rule{" "}
              <strong>{deletingRule?.name}</strong>? This action cannot be
              undone.
            </DialogDescription>
          </DialogHeader>

          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setDeleteDialogOpen(false);
                setDeletingRule(null);
              }}
              disabled={isDeleting}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={handleDelete}
              disabled={isDeleting}
            >
              {isDeleting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Delete Rule
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
