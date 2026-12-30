/**
 * The records of an organization as one ZIP of JSON files, one per table, read
 * from a single snapshot. The format is described in docs/DATA_EXPORT.md.
 *
 * The archive is built completely before anything is sent, so a failure is an
 * error and never half a file.
 */
import { Readable } from "node:stream";
import { finished } from "node:stream/promises";
import type { Prisma } from "@prisma/client";
import { ZipFile } from "yazl";
import packageJson from "../../../package.json";
import { isCloudMode } from "@/lib/deployment-mode";
import { BusyError } from "@/lib/errors";
import { openLicenceKey } from "@/lib/licence-key";
import {
  loadOrganizationScope,
  type OrganizationTable,
} from "@/lib/organization-data";
import prisma from "@/lib/prisma";
import { delegateOf, exportedTables, exportWhere } from "./tables";
import { listUploads } from "./uploads";

const PAGE_SIZE = 1000;

export const EXPORT_TRANSACTION = {
  isolationLevel: "RepeatableRead",
  maxWait: 10_000,
  timeout: 120_000,
} as const;

export interface DataExport {
  zip: Buffer;
  /** Records in all tables together. */
  rows: number;
  slug: string;
}

interface Tally {
  rows: number;
  unreadableLicenceKeys: number;
}

type Row = Record<string, unknown>;

/** A table's rows in pages, ordered by primary key. */
async function* pages(
  db: Prisma.TransactionClient,
  { model, id }: OrganizationTable,
  where: Record<string, unknown>,
): AsyncGenerator<Row[]> {
  let last: unknown;
  for (;;) {
    const rows = await delegateOf(db, model).findMany({
      where:
        last === undefined ? where : { AND: [where, { [id]: { gt: last } }] },
      orderBy: { [id]: "asc" },
      take: PAGE_SIZE,
    });
    if (rows.length > 0) yield rows;
    if (rows.length < PAGE_SIZE) return;
    last = rows[rows.length - 1][id];
  }
}

/** A row without its secret columns, with licence keys readable. */
function exportedRow(table: OrganizationTable, row: Row, tally: Tally): Row {
  const copy: Row = {};
  for (const [column, value] of Object.entries(row)) {
    if (table.secret?.includes(column)) continue;
    const rewrite = table.exportAs?.[column];
    copy[column] = rewrite ? rewrite(value) : value;
  }
  if (table.model === "licence" && copy.licencekey) {
    copy.licencekey = openLicenceKey(copy.licencekey as string);
    if (copy.licencekey === null) tally.unreadableLicenceKeys += 1;
  }
  return copy;
}

async function* jsonArray(
  rows: AsyncGenerator<Row[]>,
  table: OrganizationTable,
  tally: Tally,
): AsyncGenerator<string> {
  let separator = "[\n";
  for await (const page of rows) {
    tally.rows += page.length;
    const lines = page.map((row) =>
      JSON.stringify(exportedRow(table, row, tally)),
    );
    yield separator + lines.join(",\n");
    separator = ",\n";
  }
  yield separator === "[\n" ? "[]\n" : "\n]\n";
}

function notes(): string[] {
  const all = [
    "The uploaded files are not in this archive. They come as separate file parts; `uploads` lists what those should hold.",
  ];
  if (!isCloudMode()) {
    all.push(
      "Rows that carry no organization, for example from a directory or device sync that runs without one, are not part of this export.",
    );
  }
  return all;
}

export async function writeDataExport(
  db: Prisma.TransactionClient,
  organizationId: string,
): Promise<DataExport> {
  const exportedAt = new Date().toISOString();
  const scope = await loadOrganizationScope(db, organizationId);
  const organization = await db.organization.findUniqueOrThrow({
    where: { id: organizationId },
    select: { id: true, name: true, slug: true },
  });

  const zip = new ZipFile();
  const output = zip.outputStream as Readable;
  const chunks: Buffer[] = [];
  output.on("data", (chunk: Buffer) => chunks.push(chunk));
  const written = finished(output);

  const tally: Tally = { rows: 0, unreadableLicenceKeys: 0 };
  const tables: object[] = [];
  for (const table of exportedTables) {
    const file = `data/${table.table}.json`;
    const before = tally.rows;
    const where = exportWhere(table, scope);
    const source = Readable.from(
      jsonArray(pages(db, table, where), table, tally),
      { objectMode: false },
    );
    zip.addReadStream(source, file);
    await finished(source);
    tables.push({
      table: table.table,
      file,
      rows: tally.rows - before,
      omittedColumns: table.secret ?? [],
    });
  }

  const uploads = await listUploads(db, scope);
  const manifest = {
    formatVersion: 1,
    appVersion: packageJson.version,
    exportedAt,
    organization,
    tables,
    uploads: uploads.map((upload) => ({
      path: upload.path,
      kind: upload.kind,
      attachmentId: upload.attachmentId,
      originalName: upload.originalName,
      size: upload.size,
      uploadedAt: upload.uploadedAt.toISOString(),
    })),
    unreadableLicenceKeys: tally.unreadableLicenceKeys,
    notes: notes(),
  };
  zip.addBuffer(
    Buffer.from(JSON.stringify(manifest, null, 2)),
    "manifest.json",
  );
  zip.end();
  await written;
  return {
    zip: Buffer.concat(chunks),
    rows: tally.rows,
    slug: organization.slug,
  };
}

let building = false;

/**
 * One at a time per server process: each holds one of a few database
 * connections and the whole archive in memory while it is built.
 */
export async function buildDataExport(
  organizationId: string,
): Promise<DataExport> {
  if (building) {
    throw new BusyError(
      "An export is being prepared already. Please try again in a minute.",
    );
  }
  building = true;
  try {
    return await prisma.$transaction(
      (db) => writeDataExport(db, organizationId),
      EXPORT_TRANSACTION,
    );
  } finally {
    building = false;
  }
}
