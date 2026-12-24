/**
 * Reading numbers, dates and yes/no values of an import file, in German and
 * international form. A value that can be read in two ways is never guessed:
 * the rest of its column has to settle it.
 */

export type ValueKind = "money" | "integer" | "date" | "boolean";

export type CellValue =
  | { value: string | number | Date | boolean | null }
  | { error: string; ambiguous?: boolean };

type Reading = number | Date;

/** What a cell means in each of the two ways of writing it that fit. */
interface Readings {
  de?: Reading;
  en?: Reading;
}

const CURRENCY = /^(?:€|\$|£|EUR|USD|CHF|GBP)|(?:€|\$|£|EUR|USD|CHF|GBP)$/gi;
// German: 1.299,99. International: 1,299.99.
const NUMBER_DE = /^-?(?:\d+|[1-9]\d{0,2}(?:\.\d{3})+)(?:,\d+)?$/;
const NUMBER_EN = /^-?(?:\d+|[1-9]\d{0,2}(?:,\d{3})+)(?:\.\d+)?$/;

const MAX_MONEY = 99_999_999.99;
const MAX_INTEGER = 2_147_483_647;
/** No number, date or yes/no is longer. Checked before any pattern runs. */
const MAX_CELL_LENGTH = 64;

const TRUE_WORDS = new Set(["true", "yes", "ja", "wahr", "1"]);
const FALSE_WORDS = new Set(["false", "no", "nein", "falsch", "0"]);

const HINTS: Record<Exclude<ValueKind, "boolean">, string> = {
  money:
    "Write it without thousands separator (1299) or with cents (1299,00 or 1299.00).",
  integer: "Write whole numbers without thousands separator, for example 1299.",
  date: "Write dates as YYYY-MM-DD or DD.MM.YYYY.",
};

function numberReadings(cell: string): Readings {
  const readings: Readings = {};
  if (NUMBER_DE.test(cell)) {
    readings.de = Number(cell.replace(/\./g, "").replace(",", "."));
  }
  if (NUMBER_EN.test(cell)) readings.en = Number(cell.replace(/,/g, ""));
  return readings;
}

/** Midnight UTC, or nothing for a day the calendar does not have. */
function utcDay(year: string, month: string, day: string): Date | undefined {
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  return date.getUTCMonth() === Number(month) - 1 &&
    date.getUTCDate() === Number(day)
    ? date
    : undefined;
}

/** `de` is day before month, `en` month before day. */
function dateReadings(cell: string): Readings {
  const iso = cell.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ][\d:.]+Z?)?$/);
  if (iso) {
    const date = utcDay(iso[1], iso[2], iso[3]);
    return { de: date, en: date };
  }
  const dotted = cell.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
  if (dotted) {
    const date = utcDay(dotted[3], dotted[2], dotted[1]);
    return { de: date, en: date };
  }
  const slashed = cell.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!slashed) return {};
  const [, first, second, year] = slashed;
  return {
    de: utcDay(year, second, first),
    en: utcDay(year, first, second),
  };
}

/** The one way of writing a cell allows, if it allows only one. */
function onlyForm({ de, en }: Readings): keyof Readings | undefined {
  if (de !== undefined && en === undefined) return "de";
  if (en !== undefined && de === undefined) return "en";
  return undefined;
}

function checkRange(kind: ValueKind, value: Reading, cell: string): CellValue {
  if (value instanceof Date) return { value };
  if (value < 0) return { error: `"${cell}" must not be negative.` };
  if (kind === "integer") {
    return Number.isInteger(value) && value <= MAX_INTEGER
      ? { value }
      : { error: `"${cell}" is not a whole number that can be stored.` };
  }
  const cents = value * 100;
  if (Math.abs(cents - Math.round(cents)) > 1e-6) {
    return { error: `"${cell}" has more than two decimal places.` };
  }
  return value <= MAX_MONEY ? { value } : { error: `"${cell}" is too large.` };
}

function readBoolean(cell: string): CellValue {
  if (cell === "") return { value: null };
  const word = cell.toLowerCase();
  if (TRUE_WORDS.has(word)) return { value: true };
  if (FALSE_WORDS.has(word)) return { value: false };
  return {
    error: `"${cell}" is not yes or no. Use yes/no, ja/nein, true/false or 1/0.`,
  };
}

/** Read all cells of one column; the column as a whole settles its form. */
export function readColumn(kind: ValueKind, cells: string[]): CellValue[] {
  const tooLong = cells.map((cell) => cell.length > MAX_CELL_LENGTH);
  const short = cells.map((cell, index) => (tooLong[index] ? "" : cell));
  return readShortCells(kind, short).map((value, index) =>
    tooLong[index]
      ? {
          error: `"${cells[index].slice(0, MAX_CELL_LENGTH)}…" is too long for this column.`,
        }
      : value,
  );
}

function readShortCells(kind: ValueKind, cells: string[]): CellValue[] {
  if (kind === "boolean") return cells.map(readBoolean);

  const readings = cells.map((cell) =>
    kind === "date"
      ? dateReadings(cell)
      : numberReadings(cell.replace(CURRENCY, "").trim()),
  );
  const forms = new Set(readings.map(onlyForm).filter((form) => !!form));
  const columnForm = forms.size === 1 ? [...forms][0] : undefined;

  return cells.map((cell, index) => {
    if (cell === "") return { value: null };
    const { de, en } = readings[index];
    const own = onlyForm(readings[index]);
    if (own) return checkRange(kind, readings[index][own]!, cell);
    if (de === undefined || en === undefined) {
      return {
        error:
          kind === "date"
            ? `"${cell}" is not a date. ${HINTS.date}`
            : `"${cell}" is not a number. Use a form such as 1299.99 or 1.299,99.`,
      };
    }
    if (de.valueOf() === en.valueOf()) return checkRange(kind, de, cell);
    if (columnForm) {
      return checkRange(kind, readings[index][columnForm]!, cell);
    }
    return {
      error: `"${cell}" can be read in two ways. ${HINTS[kind]}`,
      ambiguous: true,
    };
  });
}
