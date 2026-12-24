/**
 * Custom field values of a record. Every read and write goes through the
 * definitions of the organization, so a value of another organization's field
 * can neither be read nor written.
 */
import type { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import type { CustomFieldChange } from "@/lib/audit-change";
import type { AuthUser } from "@/lib/api-auth";
import { parseCustomFieldOptions } from "@/lib/custom-field-options";
import { getEffectiveEntitlements } from "@/lib/entitlements";
import { allowsFeature } from "@/lib/entitlements-shared";
import { CustomFieldError, EntitlementError } from "@/lib/errors";

/** Kinds of record with custom fields, and the permission prefix of each. */
export const CUSTOM_FIELD_PERMISSION = {
  asset: "asset",
  accessory: "accessory",
  consumable: "consumable",
  licence: "license",
  component: "component",
} as const;

export type CustomFieldEntity = keyof typeof CUSTOM_FIELD_PERMISSION;

export function isCustomFieldEntity(
  value: string | null,
): value is CustomFieldEntity {
  return value !== null && Object.hasOwn(CUSTOM_FIELD_PERMISSION, value);
}

const TEXT_LIMIT = 500;
const TEXTAREA_LIMIT = 5000;

function isDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const day = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().startsWith(value);
}

function isWebAddress(value: string): boolean {
  try {
    return ["http:", "https:"].includes(new URL(value).protocol);
  } catch {
    return false;
  }
}

/** Why a value does not fit its field, as the end of a sentence; else null. */
export function customFieldValueError(
  field: { fieldType: string; options: string | null },
  value: string,
): string | null {
  const limit = field.fieldType === "textarea" ? TEXTAREA_LIMIT : TEXT_LIMIT;
  if (value.length > limit) {
    return `must be ${limit} characters or fewer`;
  }
  switch (field.fieldType) {
    case "number":
    case "currency":
      return Number.isFinite(Number(value)) ? null : "must be a number";
    case "date":
      return isDay(value) ? null : "must be a date";
    case "checkbox":
      return value === "true" || value === "false"
        ? null
        : "must be ticked or not";
    case "select":
      return parseCustomFieldOptions(field.options).includes(value)
        ? null
        : "must be one of its options";
    case "multiselect": {
      const options = parseCustomFieldOptions(field.options);
      return value.split(",").every((part) => options.includes(part.trim()))
        ? null
        : "must be made of its options";
    }
    case "url":
      return isWebAddress(value)
        ? null
        : "must be a web address starting with http:// or https://";
    case "email":
      return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
        ? null
        : "must be an email address";
    case "color":
      return /^#[0-9a-f]{6}$/i.test(value) ? null : "must be a colour";
    default:
      return null;
  }
}

const definitionSelect = {
  id: true,
  name: true,
  fieldType: true,
  options: true,
  isRequired: true,
  displayOrder: true,
} as const;

/**
 * The organization's active fields for one kind of record, each with the value
 * of that record. Without a record every value is empty.
 */
export async function getCustomFields(
  orgId: string,
  entityType: CustomFieldEntity,
  entityId: string | null,
) {
  const definitions = await prisma.custom_field_definitions.findMany({
    where: { organizationId: orgId, entityType, isActive: true },
    orderBy: { displayOrder: "asc" },
    select: definitionSelect,
  });
  const values =
    entityId && definitions.length > 0
      ? await prisma.custom_field_values.findMany({
          where: {
            entityId,
            fieldId: { in: definitions.map((field) => field.id) },
          },
          select: { fieldId: true, value: true },
        })
      : [];
  const byField = new Map(values.map((row) => [row.fieldId, row.value]));
  return definitions.map((field) => ({
    ...field,
    value: byField.get(field.id) ?? null,
  }));
}

/**
 * True when the user's organization may still write custom field values. Uses
 * the entitlements loaded with the user; only a user object without them
 * falls back to a read by organization id.
 */
export async function canEditCustomFields(user: AuthUser): Promise<boolean> {
  const entitlements =
    user.entitlements ??
    (await getEffectiveEntitlements(user.organizationId ?? null));
  return allowsFeature(entitlements, "custom_fields");
}

/**
 * The values a record request has to save. Undefined means the request knows
 * nothing about custom fields (API clients, or a form of an organization that
 * no longer has the feature): nothing is checked or written then.
 */
export async function customFieldsToSave(
  user: AuthUser,
  values: Record<string, string | null> | undefined,
): Promise<Record<string, string | null> | undefined> {
  if (!values || (await canEditCustomFields(user))) return values;
  if (Object.values(values).some((value) => value?.trim())) {
    throw new EntitlementError("custom_fields");
  }
  return undefined;
}

/**
 * Check and write the values of one record. Call it in the transaction that
 * writes the record, after the record's organization was checked, so a refusal
 * takes the record with it.
 *
 * `requireAll` checks every required field against what the record will hold
 * (saving a whole record); without it only the sent fields are checked. A
 * stored value that is sent back unchanged is never checked for its type.
 * `overwrite: false` leaves values that already exist.
 *
 * Returns the values that changed, for the audit entry of the record.
 */
export async function saveCustomFields(
  tx: Prisma.TransactionClient,
  {
    orgId,
    entityType,
    entityId,
    values,
    requireAll,
    overwrite = true,
  }: {
    orgId: string | null | undefined;
    entityType: CustomFieldEntity;
    entityId: string;
    values: Record<string, string | null> | undefined;
    requireAll: boolean;
    overwrite?: boolean;
  },
): Promise<CustomFieldChange[]> {
  if (!values) return [];
  // Never pass an undefined organization to Prisma: it would drop the filter.
  const definitions = orgId
    ? await tx.custom_field_definitions.findMany({
        where: { organizationId: orgId, entityType, isActive: true },
        orderBy: { displayOrder: "asc" },
        select: definitionSelect,
      })
    : [];

  const errors: Record<string, string> = {};
  const known = new Set(definitions.map((field) => field.id));
  for (const id of Object.keys(values)) {
    if (!known.has(id)) errors[id] = "Unknown custom field.";
  }

  const rows =
    definitions.length > 0
      ? await tx.custom_field_values.findMany({
          where: { entityId, fieldId: { in: [...known] } },
          select: { fieldId: true, value: true },
        })
      : [];
  const stored = new Map(rows.map((row) => [row.fieldId, row.value]));
  const writes: Array<{ fieldId: string; value: string | null }> = [];
  const changes: CustomFieldChange[] = [];

  for (const field of definitions) {
    const sent = Object.hasOwn(values, field.id);
    if (!sent && !requireAll) continue;
    const before = stored.get(field.id) ?? null;
    let next = before;
    if (sent && values[field.id] !== before) {
      next = values[field.id]?.trim() || null;
      const problem = next === null ? null : customFieldValueError(field, next);
      if (problem) errors[field.id] = `${field.name} ${problem}.`;
    }
    // A checkbox is always answered: it is ticked or it is not.
    if (field.isRequired && field.fieldType !== "checkbox" && !next) {
      errors[field.id] = `${field.name} is required.`;
    }
    if (!sent) continue;
    writes.push({ fieldId: field.id, value: next });
    if (next !== before && (overwrite || !stored.has(field.id))) {
      changes.push({
        fieldId: field.id,
        name: field.name,
        from: before,
        to: next,
      });
    }
  }

  if (Object.keys(errors).length > 0) throw new CustomFieldError(errors);

  for (const { fieldId, value } of writes) {
    await tx.custom_field_values.upsert({
      where: { fieldId_entityId: { fieldId, entityId } },
      create: { fieldId, entityId, value, updatedAt: new Date() },
      // An empty update keeps a value that someone saved in the meantime.
      update: overwrite ? { value, updatedAt: new Date() } : {},
    });
  }
  return changes;
}
