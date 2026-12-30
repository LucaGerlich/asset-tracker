import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import prisma from "@/lib/prisma";
import { sealLicenceKey } from "@/lib/licence-key";
import { ORGANIZATION_TABLES } from "@/lib/organization-data";
import {
  buildDataExport,
  writeDataExport,
} from "@/lib/organization-export/data";
import { summarizeExport } from "@/lib/organization-export/summary";
import { fillTenant, type FilledTenant } from "./helpers/fill-tenant";
import { jsonIn, unzip } from "./helpers/unzip";

// Integration test: fills two organizations and reads the export of one. Same
// gate as raw-sql-schema.db.test.ts: only with an explicit
// ALLOW_DESTRUCTIVE_DB_TESTS=1, never decided by the DATABASE_URL host.
const describeDb =
  process.env.DATABASE_URL && process.env.ALLOW_DESTRUCTIVE_DB_TESTS === "1"
    ? describe
    : describe.skip;

const DB_TEST = { timeout: 90_000 };
const ROLLBACK = new Error("rollback");
const LICENCE_KEY = "PLAIN-LICENCE-KEY-4711";

interface Manifest {
  formatVersion: number;
  appVersion: string;
  organization: { id: string; name: string; slug: string };
  tables: {
    table: string;
    file: string;
    rows: number;
    omittedColumns: string[];
  }[];
  uploads: {
    path: string;
    kind: string;
    attachmentId: string;
    size: number;
    uploadedAt: string;
  }[];
  unreadableLicenceKeys: number;
  notes: string[];
}

const marker = (letter: string) => `${letter}${randomUUID().slice(0, 6)}`;

/** Nothing of it is committed, so other test files never see these rows. */
async function inRolledBackTransaction(
  work: (db: Prisma.TransactionClient) => Promise<void>,
): Promise<void> {
  await prisma
    .$transaction(async (db) => {
      await work(db);
      throw ROLLBACK;
    }, DB_TEST)
    .catch((error: unknown) => {
      if (error !== ROLLBACK) throw error;
    });
}

async function exportOf(db: Prisma.TransactionClient, organizationId: string) {
  const result = await writeDataExport(db, organizationId);
  const files = unzip(result.zip);
  const manifest = jsonIn<Manifest>(files, "manifest.json");
  const rowsOf = (table: string) =>
    jsonIn<Record<string, unknown>[]>(files, `data/${table}.json`);
  return { ...result, files, manifest, rowsOf };
}

const primaryKey = (table: string) =>
  ORGANIZATION_TABLES.find((entry) => entry.table === table).id;

/** The ids an export has to hold, per table. */
function expectedIds(tenant: FilledTenant, table: string): string[] {
  const ids = tenant.ids[table];
  if (table === "audit_logs") {
    // Not what outsiders wrote about the organization.
    const [byMember, forOrganization, , , onMember] = ids;
    return [byMember, forOrganization, onMember].sort();
  }
  // Not what went to the operator's webhook.
  if (table === "webhook_deliveries") return [ids[0]];
  return [...ids].sort();
}

beforeEach(() => {
  vi.stubEnv("ENCRYPTION_KEY", "1".repeat(64));
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describeDb("the data export of an organization", () => {
  it(
    "holds its rows, its readable keys and nothing else",
    DB_TEST,
    async () => {
      await inRolledBackTransaction(async (db) => {
        const a = await fillTenant(db, marker("A"));
        const otherMarker = marker("B");
        const b = await fillTenant(db, otherMarker);
        await db.licence.updateMany({
          where: { organizationId: a.organizationId },
          data: sealLicenceKey(LICENCE_KEY),
        });
        // The filler marks every column of this name as secret. On a rule it is
        // a sentence of our own that admins read in the app, so it is exported.
        await db.automationRule.updateMany({
          where: { organizationId: a.organizationId },
          data: { lastError: "Create a ticket: the action failed." },
        });

        const { files, manifest, rowsOf, rows } = await exportOf(
          db,
          a.organizationId,
        );

        const exported = ORGANIZATION_TABLES.filter((table) => table.exported);
        expect([...files.keys()].sort()).toEqual(
          [
            "manifest.json",
            ...exported.map(({ table }) => `data/${table}.json`),
          ].sort(),
        );
        for (const { table, secret } of exported) {
          const found = rowsOf(table);
          const ids = found.map((row) => String(row[primaryKey(table)])).sort();
          expect(ids, table).toEqual(expectedIds(a, table));
          for (const column of secret ?? []) {
            expect(
              found.some((row) => column in row),
              `${table}.${column}`,
            ).toBe(false);
          }
          expect(manifest.tables).toContainEqual({
            table,
            file: `data/${table}.json`,
            rows: found.length,
            omittedColumns: secret ?? [],
          });
        }
        expect(rows).toBe(manifest.tables.reduce((n, t) => n + t.rows, 0));

        const everything = [...files.values()].join("\n");
        expect(everything).not.toContain("SECRET-");
        expect(everything).not.toContain(otherMarker);
        const foreignIds = Object.values(b.ids)
          .flat()
          .filter((id) => id.length === 36);
        expect(foreignIds.filter((id) => everything.includes(id))).toEqual([]);

        expect(everything).toContain("Create a ticket: the action failed.");
        expect(rowsOf("licence")[0].licencekey).toBe(LICENCE_KEY);
        expect(manifest.unreadableLicenceKeys).toBe(0);
        expect(manifest.formatVersion).toBe(1);
        expect(manifest.organization.id).toBe(a.organizationId);
        expect(manifest.uploads.map((upload) => upload.kind).sort()).toEqual([
          "accessory",
          "asset",
          "component",
          "consumable",
        ]);
        expect(
          manifest.uploads.map((upload) => upload.attachmentId).sort(),
        ).toEqual(
          [
            "asset_attachments",
            "accessory_attachments",
            "consumable_attachments",
            "component_attachments",
          ]
            .flatMap((table) => a.ids[table])
            .sort(),
        );

        const listed = await summarizeExport(a.organizationId, db);
        expect(listed.data.rows).toBe(rows);
        expect(listed.files).toEqual({ count: 4, bytes: 4 });
        expect(listed.parts).toEqual([
          {
            number: 1,
            files: 4,
            bytes: 4,
            after: "",
            until: expect.any(String),
          },
        ]);
      });
    },
  );

  it(
    "hands out an unreadable licence key as nothing, and counts it",
    DB_TEST,
    async () => {
      await inRolledBackTransaction(async (db) => {
        const a = await fillTenant(db, marker("A"));
        // Shaped like a key sealed with another encryption key.
        await db.licence.updateMany({
          where: { organizationId: a.organizationId },
          data: { licencekey: sealLicenceKey(LICENCE_KEY).licencekey },
        });
        vi.stubEnv("ENCRYPTION_KEY", "2".repeat(64));

        const { manifest, rowsOf } = await exportOf(db, a.organizationId);

        expect(rowsOf("licence")[0].licencekey).toBeNull();
        expect(manifest.unreadableLicenceKeys).toBe(1);
      });
    },
  );

  it(
    "reads a large table page by page without losing a row",
    DB_TEST,
    async () => {
      await inRolledBackTransaction(async (db) => {
        const a = await fillTenant(db, marker("A"));
        const { organizationId } = a;
        await db.manufacturer.createMany({
          data: Array.from({ length: 2100 }, (_, n) => ({
            manufacturername: `m-${n}`,
            creation_date: new Date(),
            organizationId,
          })),
        });
        // Numbered ids, unlike every other table.
        await db.assetEvent.createMany({
          data: Array.from({ length: 1100 }, () => ({
            assetId: a.ids.asset[0],
            organizationId,
            kind: "status",
          })),
        });

        const { rowsOf } = await exportOf(db, organizationId);

        for (const [table, count] of [
          ["manufacturer", 2101],
          ["asset_events", a.ids.asset_events.length + 1100],
        ] as const) {
          const ids = rowsOf(table).map((row) => row[primaryKey(table)]);
          expect(ids, table).toHaveLength(count);
          expect(new Set(ids).size, table).toBe(count);
        }
      });
    },
  );

  it("refuses to run without an organization", DB_TEST, async () => {
    await expect(buildDataExport("")).rejects.toThrow("required");
    await expect(buildDataExport(randomUUID())).rejects.toThrow();
  });
});
