/**
 * Values that stand in for a licence key on screen. They live in their own
 * module, free of server-only imports, so client code can use them too.
 */

export const LICENCE_KEY_MASK_PREFIX = "••••";

/** Shown for a stored key that cannot be decrypted (key missing or changed). */
export const LICENCE_KEY_UNAVAILABLE =
  "Unavailable (encryption key missing or changed)";

/** Keys shorter than this are masked completely. */
export const LICENCE_KEY_MIN_LENGTH_FOR_HINT = 12;

/** Whether a submitted value is a mask or the unavailable marker, not a key. */
export function isMaskedLicenceKey(value: string): boolean {
  const trimmed = value.trim();
  return (
    trimmed.startsWith(LICENCE_KEY_MASK_PREFIX) ||
    trimmed === LICENCE_KEY_UNAVAILABLE
  );
}

export const MASKED_LICENCE_KEY_MESSAGE =
  "This looks like a masked licence key. Enter the full key.";

/**
 * A licence's holder address names a person: besides administrators, only
 * somebody with one of these permissions sees it or searches by it.
 */
export const LICENCE_HOLDER_PERMISSIONS = [
  "user:view",
  "license:assign",
  "license:edit",
] as const;
