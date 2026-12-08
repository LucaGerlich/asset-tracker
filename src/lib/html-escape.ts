/**
 * Escape a value for safe interpolation into an HTML text node or a quoted
 * attribute. Shared by the email templates and the billing handoff page.
 */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
