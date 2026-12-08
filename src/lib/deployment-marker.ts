import { isCloudMode } from "@/lib/deployment-mode";
import { logger } from "@/lib/logger";

/**
 * Fail-closed guard for hosted deployments (SaaS boundary spec, section 1).
 *
 * The cut-over script (scripts/set-deployment-mode.ts) writes the
 * system_settings row "deployment.mode" = "cloud" into the hosted database. A
 * server that finds this marker but has no CONTROL_PLANE_SECRET refuses to
 * start, so a hosted deployment that loses its secret (or a Preview pointed at
 * the production database) never runs on the self-hosted policy. A self-hosted database
 * never carries the marker.
 *
 * Only a stored "cloud" marker can stop a server. Every other outcome, a
 * failed read included, lets it start: a self-hoster must never be blocked by
 * this check.
 */

/** system_settings key of the marker. The settings routes refuse to write it. */
export const DEPLOYMENT_MODE_KEY = "deployment.mode";

/**
 * Throws when the database is marked as a cloud deployment but this server is
 * not one.
 */
export function assertDeploymentMarker(marker: string | null): void {
  if (marker === "cloud" && !isCloudMode()) {
    throw new Error(
      "Refusing to start: this database belongs to a cloud deployment, but CONTROL_PLANE_SECRET is not set",
    );
  }
}

/**
 * Reads the marker with one query. Any error (database down, table missing on
 * a fresh install, a DB-less test run) is logged and yields null. Prisma is
 * imported lazily, so a process that never calls this, such as the build,
 * never opens a connection pool.
 */
export async function readDeploymentMarker(): Promise<string | null> {
  try {
    const { default: prisma } = await import("@/lib/prisma");
    const row = await prisma.system_settings.findUnique({
      where: { settingKey: DEPLOYMENT_MODE_KEY },
      select: { settingValue: true },
    });
    return row?.settingValue ?? null;
  } catch (error) {
    logger.error(
      "Could not read the deployment marker; starting without the fail-closed check",
      { error },
    );
    return null;
  }
}

/**
 * SELF_HOSTED is gone: self-hosted is the default and CONTROL_PLANE_SECRET
 * selects cloud mode. Warns so that nobody believes the variable still works.
 */
export function warnIfSelfHostedSet(): void {
  if (process.env.SELF_HOSTED !== undefined) {
    logger.warn(
      "SELF_HOSTED is deprecated and ignored. Self-hosted is the default; remove the variable from the environment.",
    );
  }
}
