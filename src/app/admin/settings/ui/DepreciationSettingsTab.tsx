"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "sonner";
import { Edit, Info } from "lucide-react";
import {
  getMethodDisplayName,
  type DepreciationMethod,
} from "@/lib/depreciation";

export interface DepreciationCategory {
  categoryId: string;
  name: string;
  setting: {
    method: string;
    usefulLifeYears: number;
    salvagePercent: number;
  } | null;
}

interface DepreciationSettingsTabProps {
  categories: DepreciationCategory[];
}

const DEPRECIATION_METHODS = [
  {
    id: "straight_line",
    name: "Straight Line",
    description: "Equal depreciation each year",
  },
  {
    id: "declining_balance",
    name: "Double Declining Balance",
    description: "More depreciation in early years",
  },
  {
    id: "sum_of_years",
    name: "Sum of Years Digits",
    description: "Accelerated based on remaining life",
  },
];

export default function DepreciationSettingsTab({
  categories: initialCategories,
}: DepreciationSettingsTabProps) {
  const [categories, setCategories] = useState(initialCategories);
  const [editing, setEditing] = useState<DepreciationCategory | null>(null);
  const [saving, setSaving] = useState(false);
  const [formData, setFormData] = useState({
    method: "straight_line" as DepreciationMethod,
    usefulLifeYears: 5,
    salvagePercent: 10,
  });

  const handleSave = async () => {
    if (!editing) return;
    setSaving(true);

    try {
      const response = await fetch("/api/admin/depreciation", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ categoryId: editing.categoryId, ...formData }),
      });

      if (response.ok) {
        setCategories(
          categories.map((c) =>
            c.categoryId === editing.categoryId
              ? { ...c, setting: formData }
              : c,
          ),
        );
        setEditing(null);
        toast.success("Depreciation settings saved");
      } else {
        const body = await response.json().catch(() => ({}));
        toast.error(body.error || "Failed to save settings");
      }
    } catch {
      toast.error("Failed to save settings");
    } finally {
      setSaving(false);
    }
  };

  const openEditDialog = (category: DepreciationCategory) => {
    setEditing(category);
    setFormData({
      method: (category.setting?.method ??
        "straight_line") as DepreciationMethod,
      usefulLifeYears: category.setting?.usefulLifeYears ?? 5,
      salvagePercent: category.setting?.salvagePercent ?? 10,
    });
  };

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Depreciation Methods</CardTitle>
          <CardDescription>
            Configure how asset values depreciate over time for each category
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="mb-6 grid grid-cols-1 gap-4 md:grid-cols-3">
            {DEPRECIATION_METHODS.map((method) => (
              <div key={method.id} className="shadow-border rounded-lg p-4">
                <h4 className="font-medium">{method.name}</h4>
                <p className="text-muted-foreground mt-1 text-sm">
                  {method.description}
                </p>
              </div>
            ))}
          </div>

          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Category</TableHead>
                <TableHead>Method</TableHead>
                <TableHead>Useful Life</TableHead>
                <TableHead>Salvage Value</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {categories.map((category) => (
                <TableRow key={category.categoryId}>
                  <TableCell className="font-medium">{category.name}</TableCell>
                  {category.setting ? (
                    <>
                      <TableCell>
                        {getMethodDisplayName(
                          category.setting.method as DepreciationMethod,
                        )}
                      </TableCell>
                      <TableCell>
                        {category.setting.usefulLifeYears} years
                      </TableCell>
                      <TableCell>{category.setting.salvagePercent}%</TableCell>
                    </>
                  ) : (
                    <TableCell colSpan={3} className="text-muted-foreground">
                      Not set, assets keep their purchase price
                    </TableCell>
                  )}
                  <TableCell className="text-right">
                    <Button
                      aria-label={`Edit ${category.name}`}
                      variant="ghost"
                      size="sm"
                      onClick={() => openEditDialog(category)}
                    >
                      <Edit className="h-4 w-4" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
              {categories.length === 0 && (
                <TableRow>
                  <TableCell colSpan={5} className="py-8 text-center">
                    <p className="text-muted-foreground">
                      No asset categories yet. Create a category first.
                    </p>
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Info className="h-5 w-5" />
            Understanding Depreciation Methods
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div>
            <h4 className="font-medium">Straight Line</h4>
            <p className="text-muted-foreground text-sm">
              The most common method. Depreciation is spread evenly across the
              useful life. Formula: (Cost - Salvage Value) / Useful Life Years
            </p>
          </div>
          <div>
            <h4 className="font-medium">Double Declining Balance</h4>
            <p className="text-muted-foreground text-sm">
              Accelerated method that depreciates more in early years. Good for
              assets that lose value quickly. Rate is double the straight-line
              rate applied to remaining book value.
            </p>
          </div>
          <div>
            <h4 className="font-medium">Sum of Years Digits</h4>
            <p className="text-muted-foreground text-sm">
              Another accelerated method. Depreciation is based on a declining
              fraction where the numerator is the remaining useful life and
              denominator is the sum of all years.
            </p>
          </div>
        </CardContent>
      </Card>

      <Dialog
        open={editing !== null}
        onOpenChange={(open) => !open && setEditing(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Depreciation for {editing?.name}</DialogTitle>
            <DialogDescription>
              Configure depreciation parameters for this asset category
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label>Depreciation Method</Label>
              <Select
                value={formData.method}
                onValueChange={(value) =>
                  setFormData({
                    ...formData,
                    method: value as DepreciationMethod,
                  })
                }
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {DEPRECIATION_METHODS.map((method) => (
                    <SelectItem key={method.id} value={method.id}>
                      {method.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label>Useful Life (Years)</Label>
              <Input
                type="number"
                min={1}
                max={50}
                value={formData.usefulLifeYears}
                onChange={(e) =>
                  setFormData({
                    ...formData,
                    usefulLifeYears: parseInt(e.target.value) || 1,
                  })
                }
              />
              <p className="text-muted-foreground text-sm">
                How many years until the asset reaches its salvage value
              </p>
            </div>

            <div className="space-y-2">
              <Label>Salvage Value (%)</Label>
              <Input
                type="number"
                min={0}
                max={100}
                step="any"
                value={formData.salvagePercent}
                onChange={(e) =>
                  setFormData({
                    ...formData,
                    salvagePercent: parseFloat(e.target.value) || 0,
                  })
                }
              />
              <p className="text-muted-foreground text-sm">
                Percentage of original value at end of useful life (typically
                5-15%)
              </p>
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(null)}>
              Cancel
            </Button>
            <Button onClick={handleSave} disabled={saving}>
              {saving ? "Saving..." : "Save Changes"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
