/**
 * Writes everything "Export everything" offers for one organization into a
 * folder, for an organization whose admins can no longer sign in. The format is
 * described in docs/DATA_EXPORT.md.
 *
 *   bun scripts/export-organization.ts <organization id> <folder>
 *
 * Run it from the root of the app with the environment of the deployment
 * (DATABASE_URL, DB_SCHEMA, ENCRYPTION_KEY and the STORAGE_* variables),
 * after `prisma generate`. Without ENCRYPTION_KEY encrypted licence keys come
 * out empty and storage credentials cannot be read. Bun loads .env
 * automatically: check the printed database.
 *
 * It only reads, except for one activity log entry without an author. The
 * files hold licence keys and personal data: hand them over safely and delete
 * your copy.
 */
import { createWriteStream } from "node:fs";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream } from "node:stream/web";
import { AUDIT_ACTIONS, AUDIT_ENTITIES, createAuditLog } from "@/lib/audit-log";
import { buildDataExport } from "@/lib/organization-export/data";
import { exportFileName } from "@/lib/organization-export/file-names";
import {
  streamFilePart,
  type PackedCounts,
} from "@/lib/organization-export/files";
import {
  cutIntoParts,
  listOrganizationUploads,
} from "@/lib/organization-export/uploads";
import prisma from "@/lib/prisma";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A file appears under its name only once it is complete. */
async function writeComplete(
  path: string,
  write: (partial: string) => Promise<void>,
): Promise<void> {
  const partial = `${path}.partial`;
  try {
    await write(partial);
    await rename(partial, path);
  } catch (error) {
    await rm(partial, { force: true });
    throw error;
  }
  console.log(`Wrote ${path}`);
}

async function exportFiles(
  organizationId: string,
  slug: string,
  folder: string,
): Promise<PackedCounts> {
  const parts = cutIntoParts(await listOrganizationUploads(organizationId));
  const total: PackedCounts = { files: 0, missing: 0 };
  for (const [index, part] of parts.entries()) {
    const name = exportFileName(slug, `files-${index + 1}`);
    await writeComplete(join(folder, name), (partial) => {
      const body = streamFilePart({
        organizationId,
        uploads: part.uploads,
        range: { after: part.after, until: part.until },
        onPacked: ({ files, missing }) => {
          total.files += files;
          total.missing += missing;
        },
      });
      return pipeline(
        Readable.fromWeb(body as ReadableStream),
        createWriteStream(partial, { mode: 0o600 }),
      );
    });
  }
  return total;
}

/** Returns how many files could not be read. */
async function main(): Promise<number> {
  const [organizationId, folder, ...rest] = process.argv.slice(2);
  if (!UUID.test(organizationId ?? "") || !folder || rest.length > 0) {
    throw new Error(
      "Usage: bun scripts/export-organization.ts <organization id> <folder>",
    );
  }
  const database = new URL(process.env.DATABASE_URL);
  console.log(`Database: ${database.host}${database.pathname}`);
  const exists = await prisma.organization.count({
    where: { id: organizationId },
  });
  if (!exists) throw new Error("No organization has this id");
  await mkdir(folder, { recursive: true, mode: 0o700 });

  const data = await buildDataExport(organizationId);
  const name = exportFileName(data.slug, "data");
  await writeComplete(join(folder, name), (partial) =>
    writeFile(partial, data.zip, { mode: 0o600 }),
  );
  const counts = await exportFiles(organizationId, data.slug, folder);

  await createAuditLog({
    userId: null,
    action: AUDIT_ACTIONS.EXPORT,
    entity: AUDIT_ENTITIES.ORGANIZATION,
    entityId: organizationId,
    details: { part: "all", rows: data.rows, ...counts },
    system: { organizationId },
  });
  console.log(
    `Done: ${data.rows} records, ${counts.files} files, ${counts.missing} missing.`,
  );
  if (counts.missing > 0) {
    console.error(
      "INCOMPLETE: the manifest.json of each file part names the missing files.",
    );
  }
  return counts.missing;
}

main().then(
  (missing) => process.exit(missing > 0 ? 2 : 0),
  (error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  },
);
