import {
  entitlementsSchema,
  type Entitlements,
} from "@/lib/entitlements-shared";
import type { EnvRecord } from "@/lib/env-record";

/**
 * Control-plane configuration rules (SaaS boundary spec, section 6).
 *
 * Pure and free of database, logger and Next.js imports, so the startup
 * validation (env-validation.ts) and the production build preflight
 * (scripts/preflight-env.ts) share exactly one rule set. Messages name the
 * variable and the rule, never the value: secrets must not reach build logs.
 */

/** Minimum length of CONTROL_PLANE_SECRET and CONTROL_PLANE_SECRET_PREVIOUS. */
export const MIN_SECRET_LENGTH = 32;

const EMAIL_ADDRESS = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const LOCAL_HOSTS: ReadonlySet<string> = new Set(["localhost", "127.0.0.1"]);

/**
 * Parse SUPER_ADMIN_EMAILS: trimmed, lower-cased, empty entries dropped. The
 * single parser for the variable, shared with src/lib/super-admin.ts.
 */
export function parseSuperAdminEmails(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry.length > 0);
}

export interface ServiceUrlOptions {
  /** The URL must be a bare origin: the path has to be "/". */
  originOnly?: boolean;
}

/**
 * Validates a URL the core talks to or links to (the control plane's event
 * receiver, the billing service). Returns one message, or null when the value
 * is unset or acceptable. Rules: https, or http for localhost and 127.0.0.1
 * outside production; no credentials; no query or fragment; with `originOnly`
 * no path.
 */
export function validateServiceUrl(
  name: string,
  value: string | undefined,
  env: EnvRecord,
  options: ServiceUrlOptions = {},
): string | null {
  if (!value) return null;

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return `${name} must be a valid URL`;
  }

  const isLocalHttp =
    url.protocol === "http:" &&
    LOCAL_HOSTS.has(url.hostname) &&
    env.NODE_ENV !== "production";
  if (url.protocol !== "https:" && !isLocalHttp) {
    return `${name} must use https (http is allowed only for localhost outside production)`;
  }
  if (url.username || url.password) {
    return `${name} must not contain credentials`;
  }
  // new URL() drops an empty "?" or "#", so check the raw value as well.
  if (/[?#]/.test(value)) {
    return `${name} must not contain a query or fragment`;
  }
  if (options.originOnly && url.pathname !== "/") {
    return `${name} must be a bare origin (no path)`;
  }
  return null;
}

/**
 * The entitlements every new organization starts with in cloud mode. Parsed
 * from the environment on every call (never cached), so a bad value can only
 * surface as this error. Startup validation rejects such a value first.
 */
export function parseNewOrgEntitlements(
  env: EnvRecord = process.env,
): Entitlements {
  const raw = env.NEW_ORG_ENTITLEMENTS;
  if (!raw || raw.trim() === "") {
    throw new Error("NEW_ORG_ENTITLEMENTS is not set");
  }

  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new Error("NEW_ORG_ENTITLEMENTS is not valid JSON");
  }

  const result = entitlementsSchema.safeParse(json);
  if (!result.success) {
    const details = result.error.issues
      .map(
        (issue) =>
          `${issue.path.map(String).join(".") || "(root)"}: ${issue.message}`,
      )
      .join("; ");
    throw new Error(`NEW_ORG_ENTITLEMENTS is invalid (${details})`);
  }
  return result.data;
}

/**
 * Every configuration problem of the control-plane variables, as messages.
 * Empty when the configuration is fine. A deployment that sets none of the
 * variables (every self-hosted install) always passes.
 */
export function validateControlPlaneConfig(
  env: EnvRecord = process.env,
): string[] {
  const errors: string[] = [];
  const secret = env.CONTROL_PLANE_SECRET;
  const previous = env.CONTROL_PLANE_SECRET_PREVIOUS;

  if (secret && secret.length < MIN_SECRET_LENGTH) {
    errors.push(
      `CONTROL_PLANE_SECRET must be at least ${MIN_SECRET_LENGTH} characters long`,
    );
  }
  if (previous) {
    if (previous.length < MIN_SECRET_LENGTH) {
      errors.push(
        `CONTROL_PLANE_SECRET_PREVIOUS must be at least ${MIN_SECRET_LENGTH} characters long`,
      );
    }
    if (!secret) {
      errors.push(
        "CONTROL_PLANE_SECRET_PREVIOUS is set but CONTROL_PLANE_SECRET is not",
      );
    } else if (previous === secret) {
      errors.push(
        "CONTROL_PLANE_SECRET_PREVIOUS must differ from CONTROL_PLANE_SECRET",
      );
    }
  }

  // The secret switches the deployment to cloud mode: these two are then
  // mandatory, because cloud mode has no sensible default for either.
  if (secret) {
    try {
      parseNewOrgEntitlements(env);
    } catch (error) {
      errors.push(
        error instanceof Error
          ? error.message
          : "NEW_ORG_ENTITLEMENTS is invalid",
      );
    }
    const hasSuperAdmin = parseSuperAdminEmails(env.SUPER_ADMIN_EMAILS).some(
      (address) => EMAIL_ADDRESS.test(address),
    );
    if (!hasSuperAdmin) {
      errors.push(
        "SUPER_ADMIN_EMAILS must list at least one email address when CONTROL_PLANE_SECRET is set",
      );
    }
  }

  const webhookError = validateServiceUrl(
    "CONTROL_PLANE_WEBHOOK_URL",
    env.CONTROL_PLANE_WEBHOOK_URL,
    env,
  );
  if (webhookError) errors.push(webhookError);

  const billingError = validateServiceUrl("BILLING_URL", env.BILLING_URL, env, {
    originOnly: true,
  });
  if (billingError) errors.push(billingError);

  return errors;
}
