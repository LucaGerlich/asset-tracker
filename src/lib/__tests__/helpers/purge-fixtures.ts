/**
 * Tenants with rows, files and short-lived keys, and snapshots of everything
 * the database and the storage hold. The snapshots read every table from the
 * catalog, not from src/lib/organization-data.ts, so that they find a mistake
 * in that list.
 */
import { createHash, randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import type { PrismaClient } from "@prisma/client";
import type pg from "pg";
import { qualifiedTable, schemaName } from "@/lib/db-schema";
import type { StorageProvider } from "@/lib/storage/types";
import { thumbKey } from "@/lib/storage/thumbnails";
import { fillTenant, type FilledTenant } from "./fill-tenant";

export interface Tenant extends FilledTenant {
  marker: string;
  slug: string;
  emails: string[];
  usernames: string[];
  /** Keys in our storage that belong to it, thumbnails included. */
  files: string[];
  /** Bytes of the files that are no thumbnails. */
  bytes: number;
  /** A row's file that is not in our storage, as if in the tenant's bucket. */
  elsewhere: string;
}

const thumbnails = (name: string): string[] => {
  const stem = name.replace(/\.[^.]+$/, "");
  return [thumbKey(stem, "gallery"), thumbKey(stem, "list")];
};

/** Every kind of file: named by rows, old and new, and left behind. */
async function addFiles(
  db: PrismaClient,
  storage: StorageProvider,
  tenant: FilledTenant,
  marker: string,
) {
  const files: string[] = [];
  let bytes = 0;
  const put = async (key: string) => {
    const content = Buffer.from(`content of ${key} ${marker}`);
    await storage.upload(key, content, "application/octet-stream");
    files.push(key);
    if (!key.startsWith("thumbs/")) bytes += content.length;
  };

  // The filler's rows name their files without the organization's id. The
  // last kind stays out of our storage.
  const [asset, accessory, consumable, component] = await Promise.all([
    db.asset_attachments.findFirstOrThrow({
      where: { id: tenant.ids.asset_attachments[0] },
    }),
    db.accessory_attachments.findFirstOrThrow({
      where: { id: tenant.ids.accessory_attachments[0] },
    }),
    db.consumable_attachments.findFirstOrThrow({
      where: { id: tenant.ids.consumable_attachments[0] },
    }),
    db.component_attachments.findFirstOrThrow({
      where: { id: tenant.ids.component_attachments[0] },
    }),
  ]);
  for (const row of [asset, accessory, consumable]) {
    await put(row.filename);
    for (const thumbnail of thumbnails(row.filename)) await put(thumbnail);
  }

  const named = `${tenant.organizationId}-${randomUUID()}.png`;
  await db.asset_attachments.create({
    data: {
      assetId: tenant.ids.asset[0],
      filename: named,
      originalName: `${marker}.png`,
      mimeType: "image/png",
      size: 1,
      path: `/api/asset/attachments/file/${named}`,
      thumbnailPath: thumbnails(named)[0],
    },
  });
  const orphan = `${tenant.organizationId}-${randomUUID()}.pdf`;
  const lostOriginal = `${tenant.organizationId}-${randomUUID()}.jpg`;
  await put(named);
  for (const thumbnail of thumbnails(named)) await put(thumbnail);
  await put(orphan);
  await put(thumbnails(lostOriginal)[1]);
  return { files, bytes, elsewhere: component.filename };
}

/** Keys that name the tenant, its members or their addresses. */
async function addShortLivedKeys(
  client: pg.Client,
  tenant: FilledTenant,
  emails: string[],
  usernames: string[],
) {
  const { organizationId: org, memberId } = tenant;
  const insert = (table: string, columns: string, values: unknown[]) =>
    client.query(
      `INSERT INTO ${qualifiedTable(table)} ${columns} ON CONFLICT DO NOTHING`,
      values,
    );
  const rateKeys = [
    `10.0.0.1:/api/user/${memberId}`,
    `10.0.0.1:/api/internal/orgs/${org}/purge`,
    `change-password:${memberId}`,
    `password-reset-email:${emails[0].toLowerCase()}`,
  ];
  for (const key of rateKeys) {
    await insert(
      "rate_limits",
      `("key", "count", "reset_at") VALUES ($1, 1, now() + interval '1 hour')`,
      [key],
    );
  }
  for (const key of [
    `asset_count:{"organizationId":"${org}"}`,
    `user_assets_all:${org}`,
  ]) {
    await insert(
      "cache",
      `("key", "value", "expires_at") VALUES ($1, '[]', now() + interval '1 hour')`,
      [key],
    );
  }
  for (const key of [emails[0].toLowerCase(), usernames[0].toLowerCase()]) {
    await insert("account_lockouts", `("key") VALUES ($1)`, [key]);
  }
}

/** Committed, locked out, with files and short-lived keys. */
export async function createTenant(
  db: PrismaClient,
  client: pg.Client,
  storage: StorageProvider,
): Promise<Tenant> {
  // "z" is in no uuid, so a search for the marker finds only the marker.
  const marker = `Z${randomUUID().slice(0, 6)}`;
  const filled = await db.$transaction((tx) => fillTenant(tx, marker), {
    timeout: 60_000,
  });
  const organization = await db.organization.update({
    where: { id: filled.organizationId },
    data: { suspendedAt: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) },
  });
  const users = await db.user.findMany({
    where: { organizationId: filled.organizationId },
    select: { email: true, username: true },
  });
  const emails = users.flatMap((user) => user.email ?? []);
  const usernames = users.flatMap((user) => user.username ?? []);
  await addShortLivedKeys(client, filled, emails, usernames);
  return {
    ...filled,
    ...(await addFiles(db, storage, filled, marker)),
    marker,
    slug: organization.slug,
    emails,
    usernames,
  };
}

/** Every row of every table of the schema, as JSON text. */
export async function databaseSnapshot(
  client: pg.Client,
): Promise<Record<string, string[]>> {
  const tables = await client.query<{ name: string }>(
    `SELECT tablename::text AS name FROM pg_tables
     WHERE schemaname = $1 ORDER BY 1`,
    [schemaName],
  );
  const snapshot: Record<string, string[]> = {};
  for (const { name } of tables.rows) {
    const rows = await client.query<{ row: string }>(
      `SELECT row_to_json(t)::text AS row FROM ${qualifiedTable(name)} t`,
    );
    snapshot[name] = rows.rows.map((row) => row.row).sort();
  }
  return snapshot;
}

/** Whether a row or a key says anything about the tenant. */
export function mentions(tenant: Tenant): (text: string) => boolean {
  const uuids = Object.values(tenant.ids)
    .flat()
    // The ids of asset events are small numbers.
    .filter((id) => id.length === 36);
  const needles = [
    tenant.marker,
    tenant.organizationId,
    ...uuids,
    ...tenant.emails,
  ].map((needle) => needle.toLowerCase());
  return (text) => {
    const lower = text.toLowerCase();
    return needles.some((needle) => lower.includes(needle));
  };
}

/** The snapshot without the rows that match. */
export function without(
  snapshot: Record<string, string[]>,
  matches: (row: string) => boolean,
): Record<string, string[]> {
  return Object.fromEntries(
    Object.entries(snapshot)
      .filter(([table]) => table !== "organization_purges")
      .map(([table, rows]) => [table, rows.filter((row) => !matches(row))]),
  );
}

/** Every file below the storage folder, with a hash of its content. */
export async function fileSnapshot(
  folder: string,
): Promise<Record<string, string>> {
  const entries = await readdir(folder, {
    recursive: true,
    withFileTypes: true,
  });
  const snapshot: Record<string, string> = {};
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const file = join(entry.parentPath, entry.name);
    snapshot[relative(folder, file)] = createHash("sha256")
      .update(await readFile(file))
      .digest("hex");
  }
  return snapshot;
}
