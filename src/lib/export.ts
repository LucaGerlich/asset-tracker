import ExcelJS from "exceljs";
import { csvField, exportText, isDecimalLike } from "@/lib/export-values";

/**
 * Column definition for export.
 * `key` is the field name on the data object.
 * `header` is the human-readable column header.
 */
export interface ExportColumn {
  key: string;
  header: string;
}

/**
 * Supported export formats.
 */
export type ExportFormat = "csv" | "xlsx";

function formatCellValue(value: unknown): string | number | boolean | null {
  if (value === null || value === undefined) return "";
  // Decimal values become numeric cells so spreadsheets can sum and format
  // them; a value that does not fit a double stays text.
  if (isDecimalLike(value)) {
    const text = exportText(value);
    const numeric = Number(text);
    return Number.isFinite(numeric) ? numeric : text;
  }
  if (typeof value === "object") return exportText(value);
  return value as string | number | boolean;
}

function buildRows(
  data: Record<string, unknown>[],
  columns: ExportColumn[],
): (string | number | boolean | null)[][] {
  return data.map((row) => columns.map((col) => formatCellValue(row[col.key])));
}

export function generateCSV(
  data: Record<string, unknown>[],
  columns: ExportColumn[],
): string {
  const headers = columns.map((c) => csvField(c.header)).join(",");
  const lines = data.map((row) =>
    columns.map((col) => csvField(row[col.key])).join(","),
  );

  return [headers, ...lines].join("\n");
}

export async function generateXLSX(
  data: Record<string, unknown>[],
  columns: ExportColumn[],
  sheetName = "Export",
): Promise<Uint8Array> {
  const workbook = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet(sheetName);

  worksheet.columns = columns.map((col) => ({
    header: col.header,
    key: col.key,
    width: Math.max(col.header.length, 15),
  }));

  const rows = buildRows(data, columns);
  for (const row of rows) {
    worksheet.addRow(row);
  }

  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return new Uint8Array(arrayBuffer);
}

/**
 * Creates a Response for file download in either CSV or XLSX format.
 *
 * @param data      Array of objects to export
 * @param columns   Column definitions (key + header)
 * @param format    "csv" or "xlsx"
 * @param filename  Base filename without extension (e.g. "assets-export")
 * @param sheetName Optional sheet name for XLSX (defaults to "Export")
 */
export async function buildExportResponse(
  data: Record<string, unknown>[],
  columns: ExportColumn[],
  format: ExportFormat,
  filename: string,
  sheetName?: string,
): Promise<Response> {
  if (format === "xlsx") {
    const buffer = await generateXLSX(data, columns, sheetName);
    return new Response(buffer.buffer as ArrayBuffer, {
      status: 200,
      headers: {
        "Content-Type":
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${filename}.xlsx"`,
      },
    });
  }

  // Default: CSV
  const csv = generateCSV(data, columns);
  return new Response(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}.csv"`,
    },
  });
}
