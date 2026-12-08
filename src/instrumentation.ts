import * as Sentry from "@sentry/nextjs";
import { PHASE_PRODUCTION_BUILD } from "next/constants";

export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    await import("../sentry.server.config");

    const { validateAndLogEnvironment, validateEnvironment } =
      await import("@/lib/env-validation");
    const environmentIsValid = validateAndLogEnvironment();

    // Both checks below are fatal only for a production server that is really
    // starting. Skip them during `next build` (NEXT_PHASE is set there but
    // NODE_ENV is also "production") — CI builds run without secrets like
    // CRON_SECRET and without a database, and the build needs neither.
    const isProductionRuntime =
      process.env.NODE_ENV === "production" &&
      process.env.NEXT_PHASE !== PHASE_PRODUCTION_BUILD;

    // Refuse to boot a production server with missing/invalid required env vars.
    if (!environmentIsValid && isProductionRuntime) {
      const { errors } = validateEnvironment();
      throw new Error(
        `Refusing to start: environment validation failed — ${errors.join("; ")}`,
      );
    }

    const {
      assertDeploymentMarker,
      readDeploymentMarker,
      warnIfSelfHostedSet,
    } = await import("@/lib/deployment-marker");
    warnIfSelfHostedSet();

    // Fail closed: a database marked as a cloud deployment must never be served
    // without CONTROL_PLANE_SECRET. Cloud mode itself needs no read (the secret
    // is there). A failed read lets the server start; see deployment-marker.ts.
    if (isProductionRuntime) {
      const { isCloudMode } = await import("@/lib/deployment-mode");
      if (!isCloudMode()) {
        assertDeploymentMarker(await readDeploymentMarker());
      }
    }
  }

  if (process.env.NEXT_RUNTIME === "edge") {
    await import("../sentry.edge.config");
  }
}

export const onRequestError = Sentry.captureRequestError;
