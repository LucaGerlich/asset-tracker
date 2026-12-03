import { decrypt, isEncrypted } from "../../src/lib/encryption";
import { hashLicenceKey, sealLicenceKey } from "../../src/lib/licence-key";

export const CONFIRM_VARIABLE = "LICENCE_KEY_BACKFILL_CONFIRM";

/**
 * Throws unless the operator confirmed with LICENCE_KEY_BACKFILL_CONFIRM=yes.
 * Bun loads a .env file from the working directory by itself, so without this
 * a run in a checkout could reach whatever database that file names.
 */
export function assertBackfillConfirmed(
  env: Record<string, string | undefined>,
): void {
  if (env[CONFIRM_VARIABLE] !== "yes") {
    throw new Error(
      `Refusing to run: set ${CONFIRM_VARIABLE}=yes to confirm. The script connects to the database named by DATABASE_URL and encrypts every licence key that is still stored in plaintext.`,
    );
  }
}

export interface LicenceKeyRow {
  licenceid: string;
  organizationId: string | null;
  licencekey: string | null;
  licencekeyHash: string | null;
}

export type RowPlan =
  | { kind: "skip" }
  | { kind: "already"; setHash: string | null }
  | {
      kind: "convert";
      licencekey: string;
      /** null when another key of the organisation has the same trimmed value */
      licencekeyHash: string | null;
    }
  | { kind: "failed"; reason: string };

/** Identifies a hash within an organisation (the unique index scope). */
export function hashSlot(organizationId: string | null, hash: string): string {
  return `${organizationId ?? ""}:${hash}`;
}

/**
 * Decide what the backfill does with one row. `takenHashes` holds the hash
 * slots already in use in the database or claimed earlier in this run.
 * A key that is not in the encrypted format is always encrypted; it gets no
 * hash when another key of the organisation already holds it (the unique index
 * would refuse it). An encrypted key only gets its hash when the hash is
 * missing and free. A stored value that cannot be decrypted is reported and
 * never touched.
 */
export function planRow(
  row: LicenceKeyRow,
  takenHashes: ReadonlySet<string>,
): RowPlan {
  const stored = row.licencekey;
  if (stored === null || stored.trim() === "") return { kind: "skip" };

  if (!isEncrypted(stored)) {
    const sealed = sealLicenceKey(stored);
    const taken = takenHashes.has(
      hashSlot(row.organizationId, sealed.licencekeyHash),
    );
    return {
      kind: "convert",
      licencekey: sealed.licencekey,
      licencekeyHash: taken ? null : sealed.licencekeyHash,
    };
  }

  if (row.licencekeyHash) return { kind: "already", setHash: null };
  try {
    const plain = decrypt(stored);
    if (plain === stored) {
      return { kind: "failed", reason: "no usable encryption key" };
    }
    const hash = hashLicenceKey(plain);
    const free = !takenHashes.has(hashSlot(row.organizationId, hash));
    return { kind: "already", setHash: free ? hash : null };
  } catch {
    return {
      kind: "failed",
      reason: "stored value cannot be decrypted with this key",
    };
  }
}

/** host:port/database of a connection string, never with credentials. */
export function describeDatabase(connectionString: string): string {
  let url: URL;
  try {
    url = new URL(connectionString);
  } catch {
    // Not echoing the input: it contains credentials.
    throw new Error("DATABASE_URL is not a valid URL");
  }
  if (!["postgres:", "postgresql:"].includes(url.protocol)) {
    throw new Error(
      "DATABASE_URL must use the postgres: or postgresql: scheme",
    );
  }
  const database = decodeURIComponent(url.pathname.replace(/^\//, ""));
  return `${decodeURIComponent(url.hostname)}:${url.port || "5432"}/${database}`;
}
