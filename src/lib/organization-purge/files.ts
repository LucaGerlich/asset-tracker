/**
 * The files of an organization in OUR storage. A customer's own storage is
 * never read or changed here.
 */
import prisma from "@/lib/prisma";
import { filePrefix } from "@/lib/storage/file-names";
import { thumbKey } from "@/lib/storage/thumbnails";
import type { StorageProvider, StoredFile } from "@/lib/storage/types";
import {
  PurgeError,
  type ForeignReference,
} from "@/lib/organization-purge/errors";

const AT_ONCE = 10;
const CHUNK = 5_000;
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
/** The name of a file that was uploaded for an organization. */
const OF_AN_ORGANIZATION = new RegExp(`^${UUID}-${UUID}`, "i");

interface AttachmentDelegate {
  findMany: (args: object) => Promise<{ filename: string }[]>;
  count: (args: object) => Promise<number>;
}

/** The tables that name files, and the relation that owns their rows. */
function attachmentTables() {
  return [
    ["asset_attachments", prisma.asset_attachments, "asset"],
    ["accessory_attachments", prisma.accessory_attachments, "accessory"],
    ["consumable_attachments", prisma.consumable_attachments, "consumable"],
    ["component_attachments", prisma.component_attachments, "component"],
  ].map(([table, delegate, parent]) => ({
    table: table as string,
    delegate: delegate as unknown as AttachmentDelegate,
    parent: parent as string,
  }));
}

export const isThumbnail = (key: string) => key.startsWith("thumbs/");

const stem = (name: string) => name.replace(/\.[^.]+$/, "");
const thumbnailKeys = (name: string) => [
  thumbKey(stem(name), "gallery"),
  thumbKey(stem(name), "list"),
];

/** The names the organization's rows give, per table. */
async function namedByRows(organizationId: string) {
  return Promise.all(
    attachmentTables().map(async ({ table, delegate, parent }) => {
      const rows = await delegate.findMany({
        where: { [parent]: { organizationId } },
        select: { filename: true },
      });
      return { table, names: rows.map((row) => row.filename) };
    }),
  );
}

async function list(
  storage: StorageProvider,
  prefix: string,
): Promise<StoredFile[]> {
  try {
    return await storage.list(prefix);
  } catch (cause) {
    throw new PurgeError("storage_failed", undefined, undefined, { cause });
  }
}

export async function listPrefixed(
  storage: StorageProvider,
  organizationId: string,
): Promise<StoredFile[]> {
  const prefix = filePrefix(organizationId);
  const [originals, thumbnails] = await Promise.all([
    list(storage, prefix),
    list(storage, `thumbs/${prefix}`),
  ]);
  return [...originals, ...thumbnails];
}

/** Files from before the names carried the organization, if they are there. */
async function findOlder(
  storage: StorageProvider,
  name: string,
): Promise<StoredFile[]> {
  const [originals, thumbnails] = await Promise.all([
    list(storage, name),
    list(storage, `thumbs/${stem(name)}_`),
  ]);
  const wanted = [name, ...thumbnailKeys(name)];
  return [...originals, ...thumbnails].filter((file) =>
    wanted.includes(file.key),
  );
}

/**
 * Rows of others that name one of these files, or one of its thumbnails, and
 * rows of the organization that name another one's file.
 */
async function sharedNames(
  organizationId: string,
  named: { table: string; names: string[] }[],
  stored: StoredFile[],
): Promise<ForeignReference[]> {
  const prefix = filePrefix(organizationId);
  const names = [
    ...new Set([
      ...named.flatMap((table) => table.names),
      ...stored.map((file) => file.key).filter((key) => !isThumbnail(key)),
    ]),
  ];
  const found: ForeignReference[] = [];
  for (const { table, delegate, parent } of attachmentTables()) {
    const own = named.find((entry) => entry.table === table)?.names ?? [];
    let rows = own.filter(
      (name) => OF_AN_ORGANIZATION.test(name) && !name.startsWith(prefix),
    ).length;
    for (let start = 0; start < names.length; start += CHUNK) {
      const chunk = names.slice(start, start + CHUNK);
      rows += await delegate.count({
        where: {
          OR: [
            { filename: { in: chunk } },
            { thumbnailPath: { in: chunk.flatMap(thumbnailKeys) } },
          ],
          [parent]: {
            OR: [
              { organizationId: { not: organizationId } },
              { organizationId: null },
            ],
          },
        },
      });
    }
    if (rows > 0) found.push({ table, column: "filename", rows });
  }
  return found;
}

export interface OrganizationFiles {
  /** What is in our storage, thumbnails included. */
  stored: StoredFile[];
  /** Every name the organization's rows give, wherever the file is. */
  named: string[];
  /** A name that others use as well: none of the files may be deleted. */
  blockers: ForeignReference[];
}

export async function findFiles(
  storage: StorageProvider,
  organizationId: string,
): Promise<OrganizationFiles> {
  const byTable = await namedByRows(organizationId);
  const named = [...new Set(byTable.flatMap((table) => table.names))];
  const found = await listPrefixed(storage, organizationId);
  // Only a plain name can be a file we stored; anything else could lead out of
  // the folder.
  const older = named.filter(
    (name) =>
      !name.startsWith(filePrefix(organizationId)) &&
      /^[^/\\]+$/.test(name) &&
      name !== "." &&
      name !== "..",
  );
  for (let start = 0; start < older.length; start += AT_ONCE) {
    const batch = older.slice(start, start + AT_ONCE);
    const files = await Promise.all(
      batch.map((name) => findOlder(storage, name)),
    );
    found.push(...files.flat());
  }
  const stored = [...new Map(found.map((file) => [file.key, file])).values()];
  return {
    stored,
    named,
    blockers: await sharedNames(organizationId, byTable, stored),
  };
}

export interface FileDeletion {
  /** Files deleted, thumbnails not counted. */
  deleted: number;
  /** What is left to delete, thumbnails included. */
  left: number;
  failure?: unknown;
}

/** Stops at the deadline, after at least one batch, or at the first error. */
export async function deleteFiles(
  storage: StorageProvider,
  files: StoredFile[],
  deadline: number,
): Promise<FileDeletion> {
  // Thumbnails first, so that the originals counted are the last to go.
  const keys = files
    .map((file) => file.key)
    .sort((a, b) => Number(isThumbnail(b)) - Number(isThumbnail(a)));
  let deleted = 0;
  let next = 0;
  while (next < keys.length) {
    const batch = keys.slice(next, next + AT_ONCE);
    const results = await Promise.allSettled(
      batch.map((key) => storage.delete(key)),
    );
    deleted += batch.filter(
      (key, i) => results[i].status === "fulfilled" && !isThumbnail(key),
    ).length;
    const failed = results.find((result) => result.status === "rejected");
    if (failed) {
      return { deleted, left: keys.length - next, failure: failed.reason };
    }
    next += batch.length;
    if (Date.now() >= deadline) break;
  }
  return { deleted, left: keys.length - next };
}
