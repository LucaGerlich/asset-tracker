import type { EnvRecord } from "@/lib/env-record";

export interface LegalLinks {
  terms: string;
  privacy: string;
}

function parseOrigin(value: string): URL | null {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url : null;
  } catch {
    return null;
  }
}

/**
 * Links to the terms and the privacy policy, which live on the separate
 * marketing site. Without NEXT_PUBLIC_MARKETING_URL the app shows no links.
 */
export function getLegalLinks(env: EnvRecord = process.env): LegalLinks | null {
  const raw = env.NEXT_PUBLIC_MARKETING_URL;
  if (!raw) return null;
  const url = parseOrigin(raw);
  if (!url) return null;
  return {
    terms: `${url.origin}/terms`,
    privacy: `${url.origin}/privacy`,
  };
}

/** Startup check for NEXT_PUBLIC_MARKETING_URL; the message never echoes the value. */
export function validateMarketingUrl(
  env: EnvRecord = process.env,
): string | null {
  const raw = env.NEXT_PUBLIC_MARKETING_URL;
  if (!raw) return null;
  const url = parseOrigin(raw);
  if (!url) {
    return "NEXT_PUBLIC_MARKETING_URL must be a valid http(s) URL";
  }
  if (url.pathname !== "/" || url.search || url.hash) {
    return "NEXT_PUBLIC_MARKETING_URL must be a bare origin (no path, query or fragment)";
  }
  if (env.NODE_ENV === "production" && url.protocol !== "https:") {
    return "NEXT_PUBLIC_MARKETING_URL must use https in production";
  }
  return null;
}
