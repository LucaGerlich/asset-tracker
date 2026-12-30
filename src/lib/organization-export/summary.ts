import type { Prisma } from "@prisma/client";
import { loadOrganizationScope } from "@/lib/organization-data";
import prisma from "@/lib/prisma";
import { delegateOf, exportedTables, exportWhere } from "./tables";
import { cutIntoParts, listUploads } from "./uploads";

export interface ExportSummary {
  asOf: string;
  data: { rows: number };
  files: { count: number; bytes: number };
  parts: {
    number: number;
    files: number;
    bytes: number;
    after: string;
    until: string;
  }[];
}

/** What there is to download. */
export async function summarizeExport(
  organizationId: string,
  db: Prisma.TransactionClient = prisma,
): Promise<ExportSummary> {
  const asOf = new Date().toISOString();
  const scope = await loadOrganizationScope(db, organizationId);
  let rows = 0;
  for (const table of exportedTables) {
    rows += await delegateOf(db, table.model).count({
      where: exportWhere(table, scope),
    });
  }
  const uploads = await listUploads(db, scope);
  return {
    asOf,
    data: { rows },
    files: {
      count: uploads.length,
      bytes: uploads.reduce((total, upload) => total + upload.size, 0),
    },
    parts: cutIntoParts(uploads).map((part, index) => ({
      number: index + 1,
      files: part.uploads.length,
      bytes: part.bytes,
      after: part.after,
      until: part.until,
    })),
  };
}
