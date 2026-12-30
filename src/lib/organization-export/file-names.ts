/** `<slug>-<what>-<date>.zip`, safe for a header and every file system. */
export function exportFileName(slug: string, what: string): string {
  const safeSlug = slug
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60);
  const date = new Date().toISOString().slice(0, 10);
  return `${safeSlug || "organization"}-${what}-${date}.zip`;
}
