import { randomUUID } from "node:crypto";

/** What the names of all files of an organization start with. */
export function filePrefix(organizationId: string): string {
  return `${organizationId}-`;
}

/**
 * The key of a new upload. It says whose file it is, so that every file of an
 * organization can be found again, also one that no row names any more.
 */
export function newFileName(
  organizationId: string | null | undefined,
  extension: string,
): string {
  const name = `${randomUUID()}${extension}`;
  return organizationId ? `${filePrefix(organizationId)}${name}` : name;
}
