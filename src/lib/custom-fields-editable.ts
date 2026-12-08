/**
 * Whether the signed-in user's organization may still write custom field
 * values. GET /api/custom-fields/values sends the answer in this header so the
 * response body can stay a bare array; the form section falls back to its
 * read-only rendering when it reads "0". Client-safe: no server imports.
 */
export const CUSTOM_FIELDS_EDITABLE_HEADER = "X-Custom-Fields-Editable";

export function editableHeaderValue(editable: boolean): "1" | "0" {
  return editable ? "1" : "0";
}

/**
 * Only an explicit "0" means read-only. A missing header leaves editing on:
 * the value route enforces the gate when the values are saved anyway.
 */
export function isEditableFromHeader(value: string | null): boolean {
  return value !== "0";
}
