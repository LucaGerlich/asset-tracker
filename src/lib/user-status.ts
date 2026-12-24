export type UserStatusFilter = "all" | "active" | "inactive";
export type UserRoleKey = "admin" | "requester" | "requests-off";

export const STATUS_FILTER_OPTIONS: ReadonlyArray<{
  key: UserStatusFilter;
  label: string;
}> = [
  { key: "active", label: "Active" },
  { key: "inactive", label: "Inactive" },
  { key: "all", label: "All users" },
];

export const ROLE_LABELS: Record<UserRoleKey, string> = {
  admin: "Admin",
  requester: "Requester",
  "requests-off": "Requests off",
};

interface RoleFlags {
  isadmin?: boolean | null;
  canrequest?: boolean | null;
}

/** Role shown in the user table: what the user may do, not whether they are active. */
export function resolveUserRole(user: RoleFlags): UserRoleKey {
  if (user.isadmin) return "admin";
  if (user.canrequest) return "requester";
  return "requests-off";
}

/** A missing `isActive` counts as active, matching the column default. */
export function isUserActive(user: { isActive?: boolean | null }): boolean {
  return user.isActive !== false;
}

export function parseStatusFilter(value: string | null | undefined) {
  return value === "all" || value === "inactive" ? value : "active";
}

export function matchesStatusFilter(
  user: { isActive?: boolean | null },
  filter: UserStatusFilter,
): boolean {
  if (filter === "all") return true;
  return filter === "active" ? isUserActive(user) : !isUserActive(user);
}

/**
 * The people a picker may offer for a new assignment: active ones, plus the
 * current holder so that an existing assignment stays readable.
 */
export function assignableUsers<
  T extends {
    userid: string;
    firstname?: string | null;
    lastname?: string | null;
    isActive?: boolean | null;
  },
>(users: T[], holderId?: string | null): T[] {
  return users.filter((user) => isUserActive(user) || user.userid === holderId);
}

/** Users provisioned by SCIM or LDAP can be switched again by the next sync. */
export function isDirectoryLinked(user: {
  scimProviderId?: string | null;
  ldapDN?: string | null;
}): boolean {
  return Boolean(user.scimProviderId || user.ldapDN);
}

export const DIRECTORY_SYNC_HINT =
  "This user is managed by a directory. The next directory sync may change the status again.";

/**
 * An access expiry that already passed would make the expiry job deactivate a
 * reactivated user again, so it is dropped on reactivation.
 */
export function hasExpired(
  accessExpiresAt: Date | string | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!accessExpiresAt) return false;
  return new Date(accessExpiresAt).getTime() <= now.getTime();
}

/**
 * Whether an account may be used now: active and not past its access expiry.
 * Every place that grants access asks this, so that temporary access ends at
 * the stored (UTC) time and not only when the expiry job has run.
 */
export function mayUseAccount(user: {
  isActive: boolean | null;
  accessExpiresAt: Date | string | null;
}): boolean {
  return Boolean(user.isActive) && !hasExpired(user.accessExpiresAt);
}

/**
 * A stored (UTC) time as the value of a `datetime-local` input, which reads and
 * writes the viewer's local time.
 */
export function toDateTimeLocal(value: Date | string | null | undefined) {
  if (!value) return "";
  const date = new Date(value);
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

/** Domain of the placeholder address an anonymized user is left with. */
export const ANONYMIZED_EMAIL_DOMAIN = "anonymized.local";

export const ANONYMIZED_REACTIVATION_MESSAGE =
  "This user's personal data was removed. The account cannot be reactivated.";

export function isAnonymizedEmail(email: string | null | undefined): boolean {
  return Boolean(email?.toLowerCase().endsWith(`@${ANONYMIZED_EMAIL_DOMAIN}`));
}

/**
 * Data to merge into a reactivation write: drops an access expiry that already
 * passed (the expiry job would deactivate the user again). Shared by the user
 * form, SCIM and LDAP so every path behaves the same.
 */
export function passedExpiryReset(
  accessExpiresAt: Date | string | null | undefined,
): { accessExpiresAt: null } | Record<string, never> {
  return hasExpired(accessExpiresAt) ? { accessExpiresAt: null } : {};
}
