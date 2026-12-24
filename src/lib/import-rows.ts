import type { CsvRow } from "@/lib/csv";
import {
  FIELD_KINDS,
  FIELD_LABELS,
  REQUIRED_VALUES,
  type ColumnMapping,
  type ImportEntity,
} from "@/lib/import-fields";
import { readColumn, type CellValue } from "@/lib/import-values";

/** Text stays as written; typed fields are parsed. Empty cells are null. */
export type ImportValues = Record<
  string,
  string | number | boolean | Date | null
>;

export interface ImportRecord {
  line: number;
  values: ImportValues;
  /** Why the row cannot be imported; empty for a good row. */
  problems: string[];
}

/**
 * Turn the file's rows into values per field. `ambiguous` names every column
 * with a value nobody can read for sure; such a file is not imported at all.
 */
export function readRows(
  entity: ImportEntity,
  headers: string[],
  rows: CsvRow[],
  mapping: ColumnMapping,
): { records: ImportRecord[]; ambiguous: string[] } {
  const records: ImportRecord[] = rows.map((row) => ({
    line: row.line,
    values: {},
    problems: row.cells.slice(headers.length).some((cell) => cell !== "")
      ? ["This row has more values than the header has columns."]
      : [],
  }));
  const ambiguous: string[] = [];

  for (const [field, index] of Object.entries(mapping)) {
    if (index < 0) continue;
    const label = FIELD_LABELS[field] ?? field;
    const cells = rows.map((row) => row.cells[index] ?? "");
    const kind = FIELD_KINDS[field];
    const column: CellValue[] = kind
      ? readColumn(kind, cells)
      : cells.map((cell) => ({ value: cell || null }));

    const unclear: string[] = [];
    column.forEach((cell, i) => {
      if ("value" in cell) {
        records[i].values[field] = cell.value;
        return;
      }
      records[i].problems.push(`${label}: ${cell.error}`);
      if (cell.ambiguous) {
        unclear.push(`row ${rows[i].line}: ${cell.error}`);
      }
    });
    if (unclear.length > 0) {
      const more =
        unclear.length > 1 ? ` (${unclear.length} rows in this column)` : "";
      ambiguous.push(
        `Column "${headers[index]}"${headers[index] === label ? "" : ` (${label})`}, ${unclear[0]}${more}`,
      );
    }
  }

  for (const field of REQUIRED_VALUES[entity]) {
    const index = mapping[field] ?? -1;
    rows.forEach((row, i) => {
      if (index >= 0 && !row.cells[index]) {
        records[i].problems.push(`${FIELD_LABELS[field]} is required.`);
      }
    });
  }

  return { records, ambiguous };
}
