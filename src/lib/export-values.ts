// Characters a spreadsheet reads as the start of a formula, including the
// full-width forms some applications also accept. Leading quotes count too, so
// that readCsvText() can tell an added single quote from a typed one.
const FORMULA_START = /^['"\s]*[=+\-@＝＋－＠]/;

// Where a spreadsheet can begin a new cell inside a text: Excel splits a CSV
// at semicolons in countries that write decimals with a comma.
const CELL_BREAK = /([;\n])/;

/** Change every part of a text that can end up as a cell of its own. */
function mapCells(text: string, change: (part: string) => string): string {
  return text.split(CELL_BREAK).map(change).join("");
}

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
 * Plain decimal text of a Decimal-like value. `toFixed()` never switches to
 * exponent notation, which `toString()` does for very large or small values.
 */
function decimalText(value: object): string {
  const { toFixed } = value as { toFixed?: unknown };
  return typeof toFixed === "function"
    ? String(toFixed.call(value))
    : String(value);
}

/**
 * True for Decimal-like values (objects with a meaningful `toString`, other
 * than dates), which spreadsheets should receive as numbers.
 */
export function isDecimalLike(value: unknown): value is object {
  return (
    typeof value === "object" &&
    value !== null &&
    !(value instanceof Date) &&
    hasMeaningfulToString(value)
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
      ? decimalText(value)
      : JSON.stringify(value);
  }
  return String(value);
}

/**
 * Neutralise spreadsheet formulas: tabs become spaces, carriage returns are
 * dropped, and a value starting (after any leading whitespace or quotes) with
 * =, +, - or @, or their full-width forms, is prefixed with a single quote so
 * the cell is read as text. The same goes for the text after each semicolon
 * and line break.
 */
export function neutraliseFormula(text: string): string {
  const cleaned = text.replace(/\t/g, " ").replace(/\r/g, "");
  return mapCells(cleaned, (part) =>
    FORMULA_START.test(part) ? `'${part}` : part,
  );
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

/** One CSV line, without the line break. Every CSV the app writes uses it. */
export function csvLine(values: readonly unknown[]): string {
  return values.map(csvField).join(",");
}

/** A cell of a CSV file without the quotes neutraliseFormula() added to it. */
export function readCsvText(cell: string): string {
  return mapCells(cell, (part) =>
    part.startsWith("'") && FORMULA_START.test(part.slice(1))
      ? part.slice(1)
      : part,
  );
}
