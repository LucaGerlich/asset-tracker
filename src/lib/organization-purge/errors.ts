/** Why a purge, or something a started purge forbids, is refused or failed. */

const ERRORS = {
  org_not_found: [404, "Organization not found"],
  confirm_mismatch: [
    409,
    "The confirmation is not the current slug of the organization",
  ],
  org_not_locked: [409, "The organization is not locked"],
  platform_admin_member: [
    409,
    "A member of the organization is a platform administrator",
  ],
  default_sso_organization: [
    409,
    "The organization is the default one for single sign-on",
  ],
  foreign_references: [
    409,
    "Records outside the organization refer to records or files of it",
  ],
  purge_running: [409, "A purge of this organization is already running"],
  purge_conflict: [
    409,
    "Rows changed meanwhile and the deletion of rows was undone. Run it again.",
  ],
  purge_started: [409, "A purge of this organization has started"],
  storage_failed: [
    503,
    "A file could not be listed or deleted. No row was deleted. Run it again.",
  ],
} as const;

export type PurgeCode = keyof typeof ERRORS;

/** Rows that point into the organization without belonging to it. */
export interface ForeignReference {
  table: string;
  column: string;
  rows: number;
}

export function purgeMessage(code: PurgeCode): string {
  return ERRORS[code][1];
}

export class PurgeError extends Error {
  readonly status: number;

  constructor(
    readonly code: PurgeCode,
    readonly details?: ForeignReference[],
    message: string = purgeMessage(code),
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "PurgeError";
    this.status = ERRORS[code][0];
  }
}
