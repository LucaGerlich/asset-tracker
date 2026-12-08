// src/lib/control-plane/auth.ts
import { createHash, timingSafeEqual } from "node:crypto";
import type { NextResponse } from "next/server";
import { isCloudMode } from "@/lib/deployment-mode";
import { controlPlaneSecrets } from "@/lib/control-plane/keys";
import { controlPlaneError } from "@/lib/control-plane/responses";

function digest(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

/**
 * Constant-time check of an Authorization header against `Bearer <secret>`.
 * Both sides are hashed first, so the comparison time depends neither on the
 * contents nor on the length of either value. An unset or empty secret never
 * matches. (`isValidCronAuth` is not used on purpose: its default parameter
 * falls back to CRON_SECRET when the secret argument is undefined.)
 */
export function bearerMatches(
  header: string | null,
  secret: string | undefined,
): boolean {
  if (!header || !secret) return false;
  return timingSafeEqual(digest(header), digest(`Bearer ${secret}`));
}

/**
 * Guard for every /api/internal/* handler; it must be the first statement:
 *
 *   const denied = requireControlPlane(req);
 *   if (denied) return denied;
 *
 * Answers 404 outside cloud mode (before looking at the request at all) and
 * 401 unless the bearer token is the current or the previous control-plane
 * secret. CRON_SECRET and session cookies never authenticate.
 */
export function requireControlPlane(req: Request): NextResponse | null {
  if (!isCloudMode()) {
    return controlPlaneError(404, "Not found", "not_found");
  }

  const header = req.headers.get("authorization");
  const matches = controlPlaneSecrets().map((secret) =>
    bearerMatches(header, secret),
  );
  if (!matches.includes(true)) {
    return controlPlaneError(401, "Unauthorized", "unauthorized");
  }

  return null;
}
