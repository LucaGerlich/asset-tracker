"use client";

import { ListSkeleton } from "@/components/skeletons/ListSkeleton";
import { useState, useEffect, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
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
import {
  ACTION_LABELS,
  AUTOMATION_TRIGGERS,
  actionFits,
  parseAutomationActions,
  type ActionType,
} from "@/lib/automation-actions";
import {
  ActionFields,
  type ActionDraft,
  type ActionOptions,
} from "./ActionFields";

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
  lastError: string | null;
  /** Why the rule does not run, or null. */
  problem: string | null;
  createdBy: string;
  creator: {
    userid: string;
    firstname: string;
    lastname: string;
  } | null;
  createdAt: string;
  updatedAt: string;
}

const TRIGGER_BADGE_COLORS: Record<string, string> = {
  warranty_expiring: "bg-secondary text-secondary-foreground dot-amber",
  maintenance_due: "bg-secondary text-secondary-foreground dot-blue",
  asset_status_change: "bg-secondary text-secondary-foreground dot-purple",
  license_expiring: "bg-secondary text-secondary-foreground dot-red",
  stock_low: "bg-secondary text-secondary-foreground dot-amber",
};

function getTriggerLabel(trigger: string): string {
  return (
    AUTOMATION_TRIGGERS.find((t) => t.value === trigger)?.label ??
    trigger.replace(/_/g, " ")
  );
}

/** The stored { type, config } list as the form edits it. */
function toDraft(raw: string): ActionDraft {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return {};
    return Object.fromEntries(
      parsed
        .filter((item) => Object.hasOwn(ACTION_LABELS, item?.type))
        .map((item) => [
          item.type,
          Object.fromEntries(
            Object.entries(item.config ?? {}).filter(
              ([, value]) => typeof value === "string",
            ),
          ),
        ]),
    );
  } catch {
    return {};
  }
}

/** The { type, config } list the API stores, for the actions that fit. */
function toActions(draft: ActionDraft, trigger: string) {
  return Object.entries(draft)
    .filter(([type]) => actionFits(type as ActionType, trigger))
    .map(([type, config]) => ({ type, config }));
}

interface WorkflowsPageClientProps {
  /** False when the organization lacks workflow_automation: rules stay listed, deactivatable and deletable. */
  canEdit: boolean;
  options: ActionOptions;
}

export default function WorkflowsPageClient({
  canEdit,
  options,
}: WorkflowsPageClientProps) {
  const [rules, setRules] = useState<AutomationRule[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<AutomationRule | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const [formName, setFormName] = useState("");
  const [formDescription, setFormDescription] = useState("");
  const [formTrigger, setFormTrigger] = useState("");
  const [formActions, setFormActions] = useState<ActionDraft>({});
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
    setFormActions({});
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
    setFormActions(toDraft(rule.actions));
    setFormIsActive(rule.isActive);
    setDialogOpen(true);
  }

  function openDeleteDialog(rule: AutomationRule) {
    setDeletingRule(rule);
    setDeleteDialogOpen(true);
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

    const actions = toActions(formActions, formTrigger);
    const checked = parseAutomationActions(formTrigger, actions);
    if (checked.ok === false) {
      toast.error(checked.reason);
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
        // The form offers no conditions: a new rule matches every record, and
        // an edit leaves the stored conditions untouched.
        ...(!isEditing && { conditions: [] }),
        actions,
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
        const fieldError: unknown = Object.values(err.fields ?? {}).flat()[0];
        toast.error(
          typeof fieldError === "string"
            ? fieldError
            : typeof err.error === "string"
              ? err.error
              : "Failed to save rule",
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
                      {rule.problem && (
                        <p className="mt-1 text-xs whitespace-normal">
                          <Badge
                            variant="outline"
                            className="bg-secondary text-secondary-foreground dot-amber mr-2"
                          >
                            Incomplete
                          </Badge>
                          {rule.problem}
                        </p>
                      )}
                      {rule.lastError && !rule.problem && (
                        <p className="text-destructive mt-1 text-xs whitespace-normal">
                          Last error: {rule.lastError}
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
                : "Configure a new automation rule with a trigger and actions."}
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
                  {AUTOMATION_TRIGGERS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <Separator />

            <ActionFields
              trigger={formTrigger}
              draft={formActions}
              onChange={setFormActions}
              options={options}
            />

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
