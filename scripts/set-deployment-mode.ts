/**
 * Cut-over step of the SaaS boundary (phase 1b): marks a database as belonging
 * to a hosted deployment by writing system_settings "deployment.mode" = "cloud".
 * From then on a server that uses this database without CONTROL_PLANE_SECRET
 * refuses to start (src/lib/deployment-marker.ts).
 *
 * Run it only against the SaaS database, and only after the production
 * environment has CONTROL_PLANE_SECRET, NEW_ORG_ENTITLEMENTS and
 * SUPER_ADMIN_EMAILS: a Preview or any other deployment on the same database
 * without them stops starting. The call is idempotent. To undo it, delete the
 * row by hand.
 *
 * DATABASE_URL must be a postgres:// or postgresql:// URL that names host, port
 * and database explicitly, without host, hostaddr, port, dbname or service query
 * parameters; describeTarget refuses anything else.
 *
 *   bun scripts/set-deployment-mode.ts --schema public
 *   bun scripts/set-deployment-mode.ts --schema public \
 *     --confirm "host:5432/postgres/public"
 *
 * The first call only prints the target and stops. Bun loads .env
 * automatically: check the printed target before confirming it.
 */
import { parseArgs } from "node:util";
import pg from "pg";
import {
  assertColumns,
  describeTarget,
  parseSchemaName,
} from "./lib/db-target";
import {
  assertConfirmed,
  readDeploymentMode,
  writeDeploymentMode,
} from "./lib/deployment-mode-marker";

// A fingerprint of the application's schema: the marker table, and the
// organizations table phase 1a migrated. A foreign database that happens to
// have a system_settings table fails the second check.
const EXPECTED_COLUMNS = {
  system_settings: [
    "settingKey",
    "settingValue",
    "settingType",
    "category",
    "updatedAt",
  ],
  organizations: ["id", "slug", "entitlements", "lockedAt"],
} as const;

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      schema: { type: "string" },
      confirm: { type: "string" },
    },
    strict: true,
  });
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is not set");
  const schema = parseSchemaName(values.schema);
  const target = describeTarget(connectionString, schema);
  console.log(`Target: ${target}`);
  assertConfirmed(target, values.confirm);

  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    await client.query("BEGIN");
    for (const [table, columns] of Object.entries(EXPECTED_COLUMNS)) {
      await assertColumns(client, schema, table, columns);
    }
    const before = await readDeploymentMode(client, schema);
    await writeDeploymentMode(client, schema, "cloud");
    const after = await readDeploymentMode(client, schema);
    await client.query("COMMIT");
    console.log(`deployment.mode: ${before ?? "(unset)"} -> ${after}`);
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
