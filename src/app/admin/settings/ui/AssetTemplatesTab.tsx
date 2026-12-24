"use client";

import { ListSkeleton } from "@/components/skeletons/ListSkeleton";
import { useState, useEffect, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "sonner";
import { Plus, Edit, Trash2, Loader2, LayoutTemplate } from "lucide-react";

interface AssetTemplateItem {
  id: string;
  name: string;
  description: string | null;
  assetcategorytypeid: string | null;
  manufacturerid: string | null;
  modelid: string | null;
  statustypeid: string | null;
  locationid: string | null;
  supplierid: string | null;
  defaultSpecs: string | null;
  defaultNotes: string | null;
  isActive: boolean;
  organizationId: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

/** The references a template can pre-fill, and where their names come from. */
const REFERENCES = [
  {
    field: "assetcategorytypeid",
    label: "Category",
    url: "/api/assetCategory",
    name: "assetcategorytypename",
  },
  {
    field: "manufacturerid",
    label: "Manufacturer",
    url: "/api/manufacturer",
    name: "manufacturername",
  },
  { field: "modelid", label: "Model", url: "/api/model", name: "modelname" },
  {
    field: "statustypeid",
    label: "Status",
    url: "/api/statusType",
    name: "statustypename",
  },
  {
    field: "locationid",
    label: "Location",
    url: "/api/location",
    name: "locationname",
  },
  {
    field: "supplierid",
    label: "Supplier",
    url: "/api/supplier",
    name: "suppliername",
  },
] as const;

type ReferenceField = (typeof REFERENCES)[number]["field"];
type ReferenceOptions = Partial<
  Record<ReferenceField, { id: string; name: string }[]>
>;

/** Select items cannot carry an empty value. */
const NO_DEFAULT = "__none__";

async function fetchReferenceOptions(): Promise<ReferenceOptions> {
  const lists = await Promise.all(
    REFERENCES.map(async (reference) => {
      const res = await fetch(reference.url);
      if (!res.ok) throw new Error(`Failed to fetch ${reference.url}`);
      const rows: Record<string, string | null>[] = await res.json();
      return [
        reference.field,
        rows.map((row) => ({
          // Every list names its id column like the field of the template.
          id: row[reference.field] ?? "",
          name: row[reference.name] ?? "Unnamed",
        })),
      ];
    }),
  );
  return Object.fromEntries(lists);
}

export default function AssetTemplatesTab() {
  const [templates, setTemplates] = useState<AssetTemplateItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingTemplate, setEditingTemplate] =
    useState<AssetTemplateItem | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const [formName, setFormName] = useState("");
  const [formDescription, setFormDescription] = useState("");
  const [formReferences, setFormReferences] = useState<
    Partial<Record<ReferenceField, string>>
  >({});
  const [options, setOptions] = useState<ReferenceOptions>({});
  const [formDefaultSpecs, setFormDefaultSpecs] = useState("");
  const [formDefaultNotes, setFormDefaultNotes] = useState("");
  const [formIsActive, setFormIsActive] = useState(true);

  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deletingTemplate, setDeletingTemplate] =
    useState<AssetTemplateItem | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const fetchTemplates = useCallback(async () => {
    try {
      const res = await fetch("/api/asset-templates");
      if (!res.ok) throw new Error("Failed to fetch asset templates");
      const data: AssetTemplateItem[] = await res.json();
      setTemplates(data);
    } catch (err) {
      console.error("Failed to load asset templates", err);
      toast.error("Failed to load asset templates");
    }
  }, []);

  useEffect(() => {
    async function init() {
      setIsLoading(true);
      await fetchTemplates();
      setIsLoading(false);
    }
    init();
  }, [fetchTemplates]);

  useEffect(() => {
    fetchReferenceOptions()
      .then(setOptions)
      .catch((err) => {
        console.error("Failed to load the template defaults", err);
        toast.error("Failed to load the lists for the default values");
      });
  }, []);

  function resetForm() {
    setFormName("");
    setFormDescription("");
    setFormReferences({});
    setFormDefaultSpecs("");
    setFormDefaultNotes("");
    setFormIsActive(true);
  }

  function openCreateDialog() {
    setEditingTemplate(null);
    resetForm();
    setDialogOpen(true);
  }

  function openEditDialog(template: AssetTemplateItem) {
    setEditingTemplate(template);
    setFormName(template.name);
    setFormDescription(template.description ?? "");
    setFormReferences(
      Object.fromEntries(
        REFERENCES.map(({ field }) => [field, template[field] ?? ""]),
      ),
    );
    setFormDefaultSpecs(template.defaultSpecs ?? "");
    setFormDefaultNotes(template.defaultNotes ?? "");
    setFormIsActive(template.isActive);
    setDialogOpen(true);
  }

  function openDeleteDialog(template: AssetTemplateItem) {
    setDeletingTemplate(template);
    setDeleteDialogOpen(true);
  }

  async function handleSave() {
    if (!formName.trim()) {
      toast.error("Template name is required");
      return;
    }

    setIsSaving(true);
    try {
      const isEditing = !!editingTemplate;

      const payload: Record<string, unknown> = {
        name: formName.trim(),
        description: formDescription.trim() || null,
        ...Object.fromEntries(
          REFERENCES.map(({ field }) => [field, formReferences[field] || null]),
        ),
        defaultSpecs: formDefaultSpecs.trim() || null,
        defaultNotes: formDefaultNotes.trim() || null,
        isActive: formIsActive,
      };

      if (isEditing) {
        payload.id = editingTemplate.id;
      }

      const res = await fetch("/api/asset-templates", {
        method: isEditing ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const err = await res.json();
        const message =
          typeof err.error === "string"
            ? err.error
            : "Failed to save asset template";
        toast.error(message);
        return;
      }

      toast.success(
        isEditing
          ? "Asset template updated successfully"
          : "Asset template created successfully",
      );
      setDialogOpen(false);
      await fetchTemplates();
    } catch (err) {
      console.error("Failed to save asset template", err);
      toast.error("Failed to save asset template");
    } finally {
      setIsSaving(false);
    }
  }

  async function handleDelete() {
    if (!deletingTemplate) return;

    setIsDeleting(true);
    try {
      const res = await fetch("/api/asset-templates", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: deletingTemplate.id }),
      });

      if (!res.ok) {
        const err = await res.json();
        const message =
          typeof err.error === "string"
            ? err.error
            : "Failed to delete asset template";
        toast.error(message);
        return;
      }

      toast.success("Asset template deleted successfully");
      setDeleteDialogOpen(false);
      setDeletingTemplate(null);
      await fetchTemplates();
    } catch (err) {
      console.error("Failed to delete asset template", err);
      toast.error("Failed to delete asset template");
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
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <LayoutTemplate className="h-5 w-5" />
            Asset Templates
          </h2>
          <p className="text-muted-foreground mt-1 text-sm">
            Pre-configured templates for quick asset creation
          </p>
        </div>
        <Button onClick={openCreateDialog}>
          <Plus className="mr-2 h-4 w-4" />
          Create Template
        </Button>
      </div>

      <Separator />

      {/* Templates table */}
      {templates.length === 0 ? (
        <div className="text-muted-foreground py-12 text-center text-sm">
          No asset templates found. Create your first template to get started.
        </div>
      ) : (
        <div className="shadow-border overflow-hidden rounded-lg">
          <Table>
            <TableHeader>
              <TableRow className="bg-muted/50">
                <TableHead className="px-4 py-3">Name</TableHead>
                <TableHead className="hidden px-4 py-3 md:table-cell">
                  Description
                </TableHead>
                <TableHead className="px-4 py-3 text-center">Status</TableHead>
                <TableHead className="hidden px-4 py-3 sm:table-cell">
                  Created
                </TableHead>
                <TableHead className="px-4 py-3 text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {templates.map((template) => (
                <TableRow
                  key={template.id}
                  className="hover:bg-muted/30 transition-colors"
                >
                  <TableCell className="px-4 py-3 font-medium">
                    {template.name}
                  </TableCell>
                  <TableCell className="text-muted-foreground hidden max-w-[250px] truncate px-4 py-3 md:table-cell">
                    {template.description || "--"}
                  </TableCell>
                  <TableCell className="px-4 py-3 text-center">
                    {template.isActive ? (
                      <Badge
                        variant="outline"
                        className="bg-secondary text-secondary-foreground dot-green text-xs"
                      >
                        Active
                      </Badge>
                    ) : (
                      <Badge variant="secondary" className="text-xs">
                        Inactive
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell className="text-muted-foreground hidden px-4 py-3 sm:table-cell">
                    {new Date(template.createdAt).toLocaleDateString()}
                  </TableCell>
                  <TableCell className="px-4 py-3 text-right">
                    <div className="flex items-center justify-end gap-1">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => openEditDialog(template)}
                        title="Edit template"
                      >
                        <Edit className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => openDeleteDialog(template)}
                        title="Delete template"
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
              {editingTemplate
                ? "Edit Asset Template"
                : "Create Asset Template"}
            </DialogTitle>
            <DialogDescription>
              {editingTemplate
                ? "Update the asset template configuration."
                : "Create a new template to pre-fill asset creation forms."}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-6 py-2">
            {/* Name */}
            <div className="space-y-2">
              <Label htmlFor="template-name">
                Name <span className="text-destructive">*</span>
              </Label>
              <Input
                id="template-name"
                value={formName}
                onChange={(e) => setFormName(e.target.value)}
                placeholder="e.g. Standard Laptop"
                maxLength={200}
              />
            </div>

            {/* Description */}
            <div className="space-y-2">
              <Label htmlFor="template-description">Description</Label>
              <Input
                id="template-description"
                value={formDescription}
                onChange={(e) => setFormDescription(e.target.value)}
                placeholder="Brief description of this template"
              />
            </div>

            {/* Active toggle */}
            <div className="flex items-center justify-between">
              <div className="space-y-0.5">
                <Label className="font-medium">Active</Label>
                <p className="text-muted-foreground text-xs">
                  Only active templates appear in the asset creation form
                </p>
              </div>
              <Switch
                checked={formIsActive}
                onCheckedChange={setFormIsActive}
              />
            </div>

            <Separator />

            <p className="text-muted-foreground text-sm font-medium">
              Default Values (Optional)
            </p>
            <p className="text-muted-foreground -mt-4 text-xs">
              These pre-fill the asset creation form.
            </p>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {REFERENCES.map(({ field, label }) => {
                const choices = options[field] ?? [];
                const value = formReferences[field] ?? "";
                return (
                  <div key={field} className="space-y-2">
                    <Label htmlFor={`template-${field}`}>{label}</Label>
                    <Select
                      value={value || NO_DEFAULT}
                      onValueChange={(next) =>
                        setFormReferences((current) => ({
                          ...current,
                          [field]: next === NO_DEFAULT ? "" : next,
                        }))
                      }
                    >
                      <SelectTrigger id={`template-${field}`}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={NO_DEFAULT}>No default</SelectItem>
                        {choices.map((choice) => (
                          <SelectItem key={choice.id} value={choice.id}>
                            {choice.name}
                          </SelectItem>
                        ))}
                        {value && !choices.some((c) => c.id === value) && (
                          <SelectItem value={value}>Unknown record</SelectItem>
                        )}
                      </SelectContent>
                    </Select>
                  </div>
                );
              })}
            </div>

            <Separator />

            {/* Default Specs */}
            <div className="space-y-2">
              <Label htmlFor="template-specs">Default Specifications</Label>
              <Textarea
                id="template-specs"
                value={formDefaultSpecs}
                onChange={(e) => setFormDefaultSpecs(e.target.value)}
                placeholder="e.g. 16GB RAM, 512GB SSD, Intel i7"
                rows={3}
              />
            </div>

            {/* Default Notes */}
            <div className="space-y-2">
              <Label htmlFor="template-notes">Default Notes</Label>
              <Textarea
                id="template-notes"
                value={formDefaultNotes}
                onChange={(e) => setFormDefaultNotes(e.target.value)}
                placeholder="Any default notes for assets created from this template"
                rows={3}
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
              disabled={isSaving || !formName.trim()}
            >
              {isSaving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {editingTemplate ? "Save Changes" : "Create Template"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation Dialog */}
      <Dialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete Asset Template</DialogTitle>
            <DialogDescription>
              Are you sure you want to delete the template{" "}
              <strong>{deletingTemplate?.name}</strong>? This action cannot be
              undone.
            </DialogDescription>
          </DialogHeader>

          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setDeleteDialogOpen(false);
                setDeletingTemplate(null);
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
              Delete Template
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
