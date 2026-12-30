/**
 * Encrypt stored licence keys and fill the duplicate-detection hash.
 *
 *   LICENCE_KEY_BACKFILL_CONFIRM=yes bun scripts/encrypt-licence-keys.ts --dry-run
 *   LICENCE_KEY_BACKFILL_CONFIRM=yes bun scripts/encrypt-licence-keys.ts
 *
 * Without LICENCE_KEY_BACKFILL_CONFIRM=yes the script refuses to run, also for
 * --dry-run: Bun loads a .env file in the working directory by itself, which
 * could name a database the operator did not intend. DATABASE_URL and
 * ENCRYPTION_KEY must be set; the script reads no env file itself. The target
 * (host, port, database) is printed before the first query. Only rows whose
 * key is not yet in the encrypted format are converted; the script is safe to
 * run twice. A key that another licence of the same organisation already holds
 * (after trimming) is encrypted too but gets no hash, and is listed.
 */
import pg from "pg";
import { qualifiedTable } from "../src/lib/db-schema";
import {
  assertBackfillConfirmed,
  describeDatabase,
  hashSlot,
  planRow,
  type LicenceKeyRow,
} from "./lib/encrypt-licence-keys";

const LICENCE_TABLE = qualifiedTable("licence");
const BATCH_SIZE = 500;
const UNIQUE_VIOLATION = "23505";

interface Counts {
  scanned: number;
  converted: number;
  encryptedWithoutHash: number;
  alreadyConverted: number;
  hashesFilled: number;
  failed: number;
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} must be set in the environment`);
  }
  return value;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  assertBackfillConfirmed(process.env);
  const unknown = args.filter((arg) => arg !== "--dry-run");
  if (unknown.length > 0) {
    throw new Error(`Unknown argument: ${unknown.join(" ")}`);
  }
  const dryRun = args.includes("--dry-run");

  const connectionString = requireEnv("DATABASE_URL");
  if (!/^[0-9a-fA-F]{64}$/.test(requireEnv("ENCRYPTION_KEY"))) {
    throw new Error("ENCRYPTION_KEY must be a 64-character hex string");
  }
  console.log(
    `Target: ${describeDatabase(connectionString)}${dryRun ? " (dry run, nothing is written)" : ""}`,
  );

  const counts: Counts = {
    scanned: 0,
    converted: 0,
    encryptedWithoutHash: 0,
    alreadyConverted: 0,
    hashesFilled: 0,
    failed: 0,
  };

  const client = new pg.Client({
    connectionString,
    // The same rule as the app's pool in src/lib/prisma.ts.
    ssl:
      process.env.DATABASE_SSL === "true"
        ? { rejectUnauthorized: false }
        : undefined,
  });
  await client.connect();
  try {
    const taken = new Set<string>();
    const existing = await client.query<{
      organizationId: string | null;
      licencekeyHash: string;
    }>(
      `SELECT "organizationId", "licencekeyHash" FROM ${LICENCE_TABLE}
        WHERE "licencekeyHash" IS NOT NULL`,
    );
    for (const r of existing.rows) {
      taken.add(hashSlot(r.organizationId, r.licencekeyHash));
    }
    const withoutHash: string[] = [];

    let lastId = "00000000-0000-0000-0000-000000000000";
    for (;;) {
      const { rows } = await client.query<LicenceKeyRow>(
        `SELECT "licenceid", "organizationId", "licencekey", "licencekeyHash"
           FROM ${LICENCE_TABLE}
          WHERE "licenceid" > $1
          ORDER BY "licenceid"
          LIMIT $2`,
        [lastId, BATCH_SIZE],
      );
      if (rows.length === 0) break;
      lastId = rows[rows.length - 1].licenceid;

      for (const row of rows) {
        counts.scanned += 1;
        const plan = planRow(row, taken);
        if (plan.kind === "skip") continue;
        if (plan.kind === "failed") {
          counts.failed += 1;
          console.error(`Licence ${row.licenceid}: ${plan.reason}`);
          continue;
        }
        if (plan.kind === "already") {
          counts.alreadyConverted += 1;
          if (plan.setHash === null) continue;
          if (!dryRun) {
            const updated = await updateRow(client, row, {
              licencekey: row.licencekey as string,
              licencekeyHash: plan.setHash,
            });
            if (!updated) {
              counts.failed += 1;
              continue;
            }
          }
          taken.add(hashSlot(row.organizationId, plan.setHash));
          counts.hashesFilled += 1;
          continue;
        }
        if (!dryRun) {
          const updated = await updateRow(client, row, plan);
          if (!updated) {
            counts.failed += 1;
            continue;
          }
        }
        if (plan.licencekeyHash === null) {
          counts.encryptedWithoutHash += 1;
          withoutHash.push(row.licenceid);
        } else {
          taken.add(hashSlot(row.organizationId, plan.licencekeyHash));
          counts.converted += 1;
        }
      }
    }
    for (const id of withoutHash) {
      console.log(
        `Licence ${id}: encrypted without hash (same key as another licence of the organisation)`,
      );
    }
  } finally {
    await client.end();
  }

  const verb = dryRun ? "would convert" : "converted";
  console.log(
    `scanned=${counts.scanned} ${verb}=${counts.converted} ` +
      `encryptedWithoutHash=${counts.encryptedWithoutHash} ` +
      `alreadyConverted=${counts.alreadyConverted} ` +
      `hashesFilled=${counts.hashesFilled} failed=${counts.failed}`,
  );
  if (counts.failed > 0) {
    console.error(
      `${counts.failed} row(s) were left unchanged (see messages above). ` +
        "They stay readable; run again after fixing the cause.",
    );
  }
}

/**
 * Write one row. The old stored value is part of the WHERE clause, so a row
 * edited since it was read is skipped instead of overwritten. Returns false
 * when the row could not be updated.
 */
async function updateRow(
  client: pg.Client,
  row: LicenceKeyRow,
  next: { licencekey: string; licencekeyHash: string | null },
): Promise<boolean> {
  try {
    const result = await client.query(
      `UPDATE ${LICENCE_TABLE}
          SET "licencekey" = $1, "licencekeyHash" = $2
        WHERE "licenceid" = $3 AND "licencekey" IS NOT DISTINCT FROM $4`,
      [next.licencekey, next.licencekeyHash, row.licenceid, row.licencekey],
    );
    if (result.rowCount === 0) {
      console.error(`Licence ${row.licenceid}: changed while running, skipped`);
      return false;
    }
    return true;
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === UNIQUE_VIOLATION) {
      console.error(
        `Licence ${row.licenceid}: another licence of the organisation has the same key, left unchanged`,
      );
      return false;
    }
    throw error;
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
