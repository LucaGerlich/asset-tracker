/**
 * Audit entries store a field change as `{ from, to }`, but a redacted field
 * is stored as a bare string. This reads both shapes so views can render them.
 */
export function changeSides(change: unknown): { from: unknown; to: unknown } {
  if (
    typeof change === "object" &&
    change !== null &&
    !Array.isArray(change) &&
    ("from" in change || "to" in change)
  ) {
    const sides = change as { from?: unknown; to?: unknown };
    return { from: sides.from, to: sides.to };
  }
  return { from: change, to: change };
}

/**
 * The changes of an entry by field. Older entries list only the names of the
 * changed fields, which have no values to show.
 */
export function changesByField(
  changes: unknown,
): Record<string, unknown> | undefined {
  return typeof changes === "object" &&
    changes !== null &&
    !Array.isArray(changes)
    ? (changes as Record<string, unknown>)
    : undefined;
}

export interface CustomFieldChange {
  fieldId: string;
  name: string;
  from: string | null;
  to: string | null;
}

/**
 * The custom fields among the changes of an entry: the key under which each is
 * listed, and the id of its field.
 */
export function customFieldKeys(
  details: Record<string, unknown>,
): Record<string, string> {
  return (changesByField(details.customFields) ?? {}) as Record<string, string>;
}

/** The items whose recorded updates can be undone, and the right that takes. */
export const UNDO_PERMISSIONS = {
  asset: "asset:edit",
  accessory: "accessory:edit",
  license: "license:edit",
  consumable: "consumable:edit",
  component: "component:edit",
} as const;

export type UndoEntity = keyof typeof UNDO_PERMISSIONS;

export function isUndoEntity(entity: string): entity is UndoEntity {
  return Object.hasOwn(UNDO_PERMISSIONS, entity);
}

/** Set by the database or by every write; nothing to set back. */
const WRITE_STAMPS = new Set(["change_date", "updatedAt"]);

export interface RecordedChange {
  from: unknown;
  to: unknown;
}

function isRecordedChange(value: unknown): value is RecordedChange {
  return (
    typeof value === "object" &&
    value !== null &&
    "from" in value &&
    "to" in value
  );
}

/**
 * The field changes of an entry's details that hold both values. A status
 * change is shown by name, so its ids are recorded next to it.
 */
export function recordedChanges(
  details: Record<string, unknown>,
): [string, RecordedChange][] {
  const { changes, statusIds } = details;
  if (typeof changes !== "object" || changes === null) return [];
  const custom = customFieldKeys(details);
  return Object.entries(changes).flatMap<[string, RecordedChange]>(
    ([field, change]) => {
      if (Object.hasOwn(custom, field)) {
        return isRecordedChange(change) ? [[field, change]] : [];
      }
      if (WRITE_STAMPS.has(field)) return [];
      if (field === "status") {
        return isRecordedChange(statusIds) ? [["statustypeid", statusIds]] : [];
      }
      return isRecordedChange(change) ? [[field, change]] : [];
    },
  );
}
