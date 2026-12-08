import { hkdfSync } from "node:crypto";
import type { EnvRecord } from "@/lib/env-record";

/**
 * Purpose keys derived from CONTROL_PLANE_SECRET (SaaS boundary spec, 4.1).
 *
 * The secret itself is only ever the bearer credential of inbound calls. Every
 * other use (signing events, signing the billing handoff token) works with a
 * key derived for that purpose, so a leaked signature key never reveals the
 * bearer credential and keys of different purposes never match.
 */
export type KeyPurpose = "events-v1" | "handoff-v1";

const KEY_BYTES = 32;
const INFO_PREFIX = "asset-tracker/";

/**
 * HKDF-SHA256 with an empty salt and the info string `asset-tracker/<purpose>`.
 * Throws when no secret is available, so a caller can never sign with a key
 * derived from an empty string.
 */
export function deriveKey(
  purpose: KeyPurpose,
  secret: string | undefined = process.env.CONTROL_PLANE_SECRET,
): Uint8Array {
  if (!secret) {
    throw new Error("CONTROL_PLANE_SECRET is not set");
  }
  return new Uint8Array(
    hkdfSync("sha256", secret, "", `${INFO_PREFIX}${purpose}`, KEY_BYTES),
  );
}

/**
 * The secrets the core accepts as a bearer, current first. Only non-empty
 * values are returned, so an unset previous secret can never match anything.
 */
export function controlPlaneSecrets(env: EnvRecord = process.env): string[] {
  return [env.CONTROL_PLANE_SECRET, env.CONTROL_PLANE_SECRET_PREVIOUS].filter(
    (value): value is string => typeof value === "string" && value.length > 0,
  );
}
