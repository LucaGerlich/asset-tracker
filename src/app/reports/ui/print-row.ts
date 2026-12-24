import { escapeHtml } from "@/lib/html-escape";

/** A table row of the printable report. Every cell is text, never markup. */
export function printRow(cells: string[]): string {
  return `<tr>${cells.map((cell) => `<td>${escapeHtml(cell)}</td>`).join("")}</tr>`;
}
