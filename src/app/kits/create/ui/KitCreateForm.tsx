"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "sonner";
import {
  KIT_ENTITY_SOURCES,
  toKitEntityOptions,
  type KitEntityOption,
  type KitEntityType,
} from "@/lib/kit-entity-options";

const KIT_ENTITY_TYPES = Object.keys(KIT_ENTITY_SOURCES) as KitEntityType[];

type EntityOptions = Partial<Record<KitEntityType, KitEntityOption[]>>;

interface KitItemInput {
  entityType: string;
  entityId: string;
  quantity: number;
  isRequired: boolean;
  notes: string;
}

export default function KitCreateForm({
  mode = "create",
  initialData,
}: {
  mode?: "create" | "edit";
  initialData?: {
    id: string;
    name: string;
    description: string;
    isActive: boolean;
    items: KitItemInput[];
  };
}) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [name, setName] = useState(initialData?.name || "");
  const [description, setDescription] = useState(
    initialData?.description || "",
  );
  const [isActive, setIsActive] = useState(initialData?.isActive ?? true);
  const [items, setItems] = useState<KitItemInput[]>(initialData?.items || []);
  const [entityOptions, setEntityOptions] = useState<EntityOptions>({});

  // Load the pickable entities once (all four lists are org-scoped by the API).
  useEffect(() => {
    let cancelled = false;
    async function load(type: KitEntityType) {
      try {
        const res = await fetch(KIT_ENTITY_SOURCES[type].endpoint);
        const options = res.ok
          ? toKitEntityOptions(type, await res.json())
          : [];
        if (!cancelled) {
          setEntityOptions((current) => ({ ...current, [type]: options }));
        }
      } catch {
        if (!cancelled) {
          setEntityOptions((current) => ({ ...current, [type]: [] }));
        }
      }
    }
    KIT_ENTITY_TYPES.forEach((type) => void load(type));
    return () => {
      cancelled = true;
    };
  }, []);

  function addItem() {
    setItems([
      ...items,
      {
        entityType: "asset_category",
        entityId: "",
        quantity: 1,
        isRequired: true,
        notes: "",
      },
    ]);
  }

  function removeItem(index: number) {
    setItems(items.filter((_, i) => i !== index));
  }

  function updateItem(
    index: number,
    field: keyof KitItemInput,
    value: KitItemInput[keyof KitItemInput],
  ) {
    setItems(
      items.map((item, i) =>
        i === index ? { ...item, [field]: value } : item,
      ),
    );
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (items.some((item) => !item.entityId)) {
      toast.error("Choose an item for every kit line");
      return;
    }
    setLoading(true);

    try {
      const body = { name, description, isActive, items };
      const url =
        mode === "edit" ? `/api/kits/${initialData!.id}` : "/api/kits";
      const method = mode === "edit" ? "PUT" : "POST";

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || "Failed to save kit");
      }

      toast.success(mode === "edit" ? "Kit updated" : "Kit created");
      router.push("/kits");
      router.refresh();
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="max-w-2xl space-y-6">
      <div className="space-y-2">
        <Label htmlFor="name">Kit Name *</Label>
        <Input
          id="name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor="description">Description</Label>
        <Input
          id="description"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
      </div>

      <div className="flex items-center gap-2">
        <Checkbox
          id="isActive"
          checked={isActive}
          onCheckedChange={(checked) => setIsActive(checked === true)}
        />
        <Label htmlFor="isActive">Active</Label>
      </div>

      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <Label>Kit Items</Label>
          <Button type="button" variant="outline" size="sm" onClick={addItem}>
            Add Item
          </Button>
        </div>

        {items.map((item, i) => (
          <div
            key={i}
            className="shadow-border flex items-end gap-2 rounded-md p-3"
          >
            <div className="flex-1 space-y-1">
              <Label className="text-xs">Type</Label>
              <Select
                value={item.entityType}
                onValueChange={(value) =>
                  // A different type has different ids: clear the selection.
                  setItems(
                    items.map((it, idx) =>
                      idx === i
                        ? { ...it, entityType: value, entityId: "" }
                        : it,
                    ),
                  )
                }
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="asset_category">Asset Category</SelectItem>
                  <SelectItem value="accessory">Accessory</SelectItem>
                  <SelectItem value="licence">Licence</SelectItem>
                  <SelectItem value="component">Component</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex-1 space-y-1">
              <Label className="text-xs">Item</Label>
              <Select
                value={item.entityId}
                onValueChange={(value) => updateItem(i, "entityId", value)}
              >
                <SelectTrigger className="w-full">
                  <SelectValue
                    placeholder={
                      entityOptions[item.entityType as KitEntityType]
                        ? "Select..."
                        : "Loading..."
                    }
                  />
                </SelectTrigger>
                <SelectContent>
                  {(entityOptions[item.entityType as KitEntityType] ?? []).map(
                    (option) => (
                      <SelectItem key={option.id} value={option.id}>
                        {option.label}
                      </SelectItem>
                    ),
                  )}
                </SelectContent>
              </Select>
            </div>
            <div className="w-20 space-y-1">
              <Label className="text-xs">Qty</Label>
              <Input
                type="number"
                min={1}
                value={item.quantity}
                onChange={(e) =>
                  updateItem(i, "quantity", Number(e.target.value))
                }
              />
            </div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => removeItem(i)}
            >
              Remove
            </Button>
          </div>
        ))}
      </div>

      <div className="flex gap-3">
        <Button type="submit" disabled={loading}>
          {loading
            ? "Saving..."
            : mode === "edit"
              ? "Update Kit"
              : "Create Kit"}
        </Button>
        <Button type="button" variant="outline" onClick={() => router.back()}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
