import type pg from "pg";
import { DEPLOYMENT_MODE_KEY } from "@/lib/deployment-marker";
import { qualified } from "./db-target";

/**
 * Raw-SQL access to the deployment marker row of system_settings, for the
 * cut-over script. Like the other database scripts it avoids the generated
 * Prisma client, whose schema name is baked in at build time, and qualifies
 * every table with an explicit, validated schema instead.
 */

/**
 * The marker is only ever armed: the server reads "cloud" and refuses to start
 * without CONTROL_PLANE_SECRET (src/lib/deployment-marker.ts).
 */
export type DeploymentMode = "cloud";

/**
 * Refuses to continue unless --confirm repeats the printed target exactly. The
 * host of DATABASE_URL is never trusted: a marker written to the wrong
 * database makes every deployment that uses it refuse to start.
 */
export function assertConfirmed(
  target: string,
  confirm: string | undefined,
): void {
  if (confirm !== target) {
    throw new Error(
      `--confirm "${target}" is required to write the marker. Check that the target above is the hosted database.`,
    );
  }
}

export async function readDeploymentMode(
  client: pg.ClientBase,
  schema: string,
): Promise<string | null> {
  const result = await client.query<{ settingValue: string | null }>(
    `SELECT "settingValue" FROM ${qualified(schema, "system_settings")}
      WHERE "settingKey" = $1`,
    [DEPLOYMENT_MODE_KEY],
  );
  return result.rows[0]?.settingValue ?? null;
}

/** Writes the marker. Idempotent: a second call changes only updatedAt. */
export async function writeDeploymentMode(
  client: pg.ClientBase,
  schema: string,
  mode: DeploymentMode,
): Promise<void> {
  await client.query(
    `INSERT INTO ${qualified(schema, "system_settings")}
       ("settingKey", "settingValue", "settingType", "category", "description", "updatedAt")
     VALUES ($1, $2, 'string', 'deployment',
             'Fail-closed start-up marker. Written by scripts/set-deployment-mode.ts, never by the app.',
             now() AT TIME ZONE 'UTC')
     ON CONFLICT ("settingKey") DO UPDATE
       SET "settingValue" = EXCLUDED."settingValue",
           "updatedAt" = EXCLUDED."updatedAt"`,
    [DEPLOYMENT_MODE_KEY, mode],
  );
}
