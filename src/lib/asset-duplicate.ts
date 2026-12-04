/** Shown when an asset tag or serial number is already used inside the organization. */
export const DUPLICATE_ASSET_MESSAGE =
  "An asset with this tag or serial number already exists";

/** True for Prisma's unique-constraint violation (P2002). */
export function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "P2002"
  );
}
