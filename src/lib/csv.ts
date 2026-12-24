import Papa from "papaparse";
import { readCsvText } from "@/lib/export-values";

/**
 * Reading CSV files, in the browser (column mapping) and on the server
 * (import). Writing is csvLine() in export-values.
 */

/** A file that cannot be read as CSV. The message is written for the user. */
export class CsvError extends Error {}

export interface CsvRow {
  /** Row number as a spreadsheet shows it: the header is row 1. */
  line: number;
  cells: string[];
}

export interface CsvTable {
  headers: string[];
  rows: CsvRow[];
}

const DELIMITERS = [",", ";", "\t"];

/** UTF-8, UTF-16 (with or without byte order mark), else Windows-1252. */
export function decodeCsv(bytes: Uint8Array): string {
  const decode = (encoding: string) => new TextDecoder(encoding).decode(bytes);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return decode("utf-16le");
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return decode("utf-16be");
  // Text never contains a zero byte, except as half of a UTF-16 unit.
  const zero = bytes.indexOf(0);
  if (zero !== -1) return decode(zero % 2 ? "utf-16le" : "utf-16be");
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return decode("windows-1252");
  }
}

/** The delimiter that splits the header row into the most columns. */
function detectDelimiter(text: string): string {
  const columns = (delimiter: string) =>
    Papa.parse<string[]>(text, {
      delimiter,
      preview: 1,
      skipEmptyLines: "greedy",
    }).data[0]?.length ?? 0;
  return DELIMITERS.reduce((best, next) =>
    columns(next) > columns(best) ? next : best,
  );
}

export function parseCsv(text: string): CsvTable {
  const { data, errors } = Papa.parse<string[]>(text, {
    delimiter: detectDelimiter(text),
  });
  const broken = errors.find((error) => error.type === "Quotes");
  if (broken) {
    throw new CsvError(
      `The file cannot be read: a quoted field starting in row ${(broken.row ?? 0) + 1} is not closed correctly.`,
    );
  }
  const [header, ...rows] = data
    .map((cells, index) => ({
      line: index + 1,
      cells: cells.map((cell) =>
        readCsvText(cell).replace(/\r\n/g, "\n").trim(),
      ),
    }))
    .filter((row) => row.cells.some((cell) => cell !== ""));
  return { headers: header?.cells ?? [], rows };
}
