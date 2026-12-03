export type AnalyticsConfig = {
  scriptUrl: string;
  websiteId: string;
  origin: string;
};

/**
 * Optional marketing analytics. Both variables must be set and the script URL
 * must be https, otherwise analytics stays off (the default for self-hosting).
 */
export function getAnalyticsConfig(
  env: Record<string, string | undefined> = process.env,
): AnalyticsConfig | null {
  const scriptUrl = env.ANALYTICS_SCRIPT_URL?.trim();
  const websiteId = env.ANALYTICS_WEBSITE_ID?.trim();
  if (!scriptUrl || !websiteId) return null;

  try {
    const url = new URL(scriptUrl);
    if (url.protocol !== "https:") return null;
    return { scriptUrl, websiteId, origin: url.origin };
  } catch {
    return null;
  }
}
