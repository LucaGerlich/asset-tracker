import { decrypt, encrypt, hmacSensitive, isEncrypted } from "@/lib/encryption";
import {
  LICENCE_HOLDER_PERMISSIONS,
  LICENCE_KEY_MASK_PREFIX,
  LICENCE_KEY_MIN_LENGTH_FOR_HINT,
  LICENCE_KEY_UNAVAILABLE,
} from "@/lib/licence-key-markers";

export {
  isMaskedLicenceKey,
  LICENCE_KEY_UNAVAILABLE,
  MASKED_LICENCE_KEY_MESSAGE,
} from "@/lib/licence-key-markers";

export interface SealedLicenceKey {
  licencekey: string;
  licencekeyHash: string;
}

/** Hash used to detect duplicate keys inside an organisation. */
export function hashLicenceKey(plain: string): string {
  return hmacSensitive(plain.trim());
}

/** Encrypt a licence key for storage and compute its lookup hash. */
export function sealLicenceKey(plain: string): SealedLicenceKey {
  const trimmed = plain.trim();
  return {
    licencekey: encrypt(trimmed),
    licencekeyHash: hmacSensitive(trimmed),
  };
}

/**
 * Read a stored key. A legacy plaintext value is returned unchanged; a value
 * that cannot be decrypted (wrong or missing encryption key) yields null.
 */
export function openLicenceKey(stored: string | null): string | null {
  if (!stored) return null;
  if (!isEncrypted(stored)) return stored;
  try {
    const opened = decrypt(stored);
    // decrypt() hands the input back unchanged when no key is configured.
    return opened === stored ? null : opened;
  } catch {
    return null;
  }
}

/**
 * Show the last four characters of a key with at least 12 characters; a
 * shorter key is hidden completely so the mask never reveals a large part of it.
 */
export function maskLicenceKey(plain: string | null): string | null {
  if (!plain) return null;
  return plain.length >= LICENCE_KEY_MIN_LENGTH_FOR_HINT
    ? `${LICENCE_KEY_MASK_PREFIX}${plain.slice(-4)}`
    : LICENCE_KEY_MASK_PREFIX;
}

/**
 * What a caller may see of a stored key. A stored value that cannot be read
 * is shown as the unavailable marker, never as an empty value.
 */
export function presentLicenceKey(
  stored: string | null,
  canView: boolean,
): string | null {
  if (!stored) return null;
  const opened = openLicenceKey(stored);
  if (opened === null) return LICENCE_KEY_UNAVAILABLE;
  return canView ? opened : maskLicenceKey(opened);
}

/** What of a licence's secrets and people a viewer may see. */
export interface LicenceRights {
  /** The full licence key. */
  key: boolean;
  /** The address the licence is registered to. */
  holder: boolean;
}

/** For names that are stored or shown to people with different rights. */
export const NO_LICENCE_RIGHTS: LicenceRights = { key: false, holder: false };

export function licenceRights(user: {
  isAdmin: boolean;
  permissions: ReadonlySet<string>;
}): LicenceRights {
  return {
    key: user.isAdmin || user.permissions.has("license:edit"),
    holder:
      user.isAdmin ||
      LICENCE_HOLDER_PERMISSIONS.some((p) => user.permissions.has(p)),
  };
}

/**
 * A row as the viewer may see it: the key masked without the right to it, the
 * holder's address left out likewise, and never the lookup hash, which has no
 * use outside the database.
 */
export function presentLicenceRow<T extends { licencekey: string | null }>(
  row: T,
  rights: LicenceRights,
): T {
  const copy: Record<string, unknown> = {
    ...row,
    licencekey: presentLicenceKey(row.licencekey, rights.key),
  };
  delete copy.licencekeyHash;
  if (!rights.holder) delete copy.licensedtoemail;
  return copy as T;
}
