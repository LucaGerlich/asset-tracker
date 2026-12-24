"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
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
import { toast } from "sonner";

interface AuditCampaignFormProps {
  locations: { locationid: string; locationname: string | null }[];
  categories: {
    assetcategorytypeid: string;
    assetcategorytypename: string;
  }[];
}

export default function AuditCampaignForm({
  locations,
  categories,
}: AuditCampaignFormProps) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [scopeType, setScopeType] = useState("all");
  const [scopeId, setScopeId] = useState("");

  const scopeOptions =
    scopeType === "location"
      ? locations.map((l) => ({
          id: l.locationid,
          name: l.locationname ?? "Unnamed location",
        }))
      : categories.map((c) => ({
          id: c.assetcategorytypeid,
          name: c.assetcategorytypename,
        }));
  const scopeNoun = scopeType === "location" ? "Location" : "Category";

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (scopeType !== "all" && !scopeId) {
      toast.error(`Choose a ${scopeNoun.toLowerCase()} for the audit`);
      return;
    }
    setLoading(true);

    try {
      const body = {
        name,
        description: description || undefined,
        dueDate: dueDate || undefined,
        scopeType,
        scopeId: scopeType === "all" ? undefined : scopeId,
      };

      const res = await fetch("/api/audits", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || "Failed to create campaign");
      }

      const campaign = await res.json();
      toast.success("Campaign created");
      router.push(`/audits/${campaign.id}`);
      router.refresh();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="max-w-2xl space-y-6">
      <div className="space-y-2">
        <Label htmlFor="name">Campaign Name *</Label>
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

      <div className="space-y-2">
        <Label htmlFor="dueDate">Due Date</Label>
        <Input
          id="dueDate"
          type="date"
          value={dueDate}
          onChange={(e) => setDueDate(e.target.value)}
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor="scopeType">Scope</Label>
        <Select
          value={scopeType}
          onValueChange={(value) => {
            setScopeType(value);
            setScopeId("");
          }}
        >
          <SelectTrigger id="scopeType">
            <SelectValue placeholder="Select scope" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Assets</SelectItem>
            <SelectItem value="location">By Location</SelectItem>
            <SelectItem value="category">By Category</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {scopeType !== "all" && (
        <div className="space-y-2">
          <Label htmlFor="scopeId">{scopeNoun}</Label>
          <Select value={scopeId} onValueChange={setScopeId}>
            <SelectTrigger id="scopeId">
              <SelectValue
                placeholder={`Select a ${scopeNoun.toLowerCase()}`}
              />
            </SelectTrigger>
            <SelectContent>
              {scopeOptions.map((option) => (
                <SelectItem key={option.id} value={option.id}>
                  {option.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      <div className="flex gap-3">
        <Button type="submit" disabled={loading}>
          {loading ? "Creating..." : "Create Campaign"}
        </Button>
        <Button type="button" variant="outline" onClick={() => router.back()}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
