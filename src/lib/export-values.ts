const FORMULA_PREFIXES = ["=", "+", "-", "@"];

/**
 * True for objects whose own `toString` is meaningful, such as Prisma Decimal
 * (Decimal.js) values. Plain objects and arrays are serialised as JSON.
 */
function hasMeaningfulToString(value: object): boolean {
  if (Array.isArray(value)) return false;
  return (
    typeof value.toString === "function" &&
    value.toString !== Object.prototype.toString
  );
}

/**
 * Text of a value as it appears in an export. Dates become ISO dates (YYYY-MM-DD),
 * Decimal-like values plain text, other objects JSON.
 */
export function exportText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return value.toISOString().split("T")[0];
  if (typeof value === "object") {
    return hasMeaningfulToString(value)
      ? value.toString()
      : JSON.stringify(value);
  }
  return String(value);
}

/**
 * Neutralise spreadsheet formulas: tabs and carriage returns are dropped and
 * a leading =, +, - or @ is prefixed with a single quote so the cell is read
 * as text.
 */
export function neutraliseFormula(text: string): string {
  const cleaned = text.replace(/\t/g, " ").replace(/\r/g, "");
  return FORMULA_PREFIXES.some((p) => cleaned.startsWith(p))
    ? "'" + cleaned
    : cleaned;
}

/**
 * One CSV field. Numbers, booleans, dates and Decimal values cannot carry a
 * formula and are written as they are; free text is neutralised. Quotes are
 * added only when the text contains a comma, quote or line break.
 */
export function csvField(value: unknown): string {
  const isFreeText =
    typeof value === "string" ||
    (typeof value === "object" &&
      value !== null &&
      !(value instanceof Date) &&
      !hasMeaningfulToString(value));
  const text = isFreeText
    ? neutraliseFormula(exportText(value))
    : exportText(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
