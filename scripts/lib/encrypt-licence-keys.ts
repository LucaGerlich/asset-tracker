import { decrypt, isEncrypted } from "../../src/lib/encryption";
import { hashLicenceKey, sealLicenceKey } from "../../src/lib/licence-key";

export interface LicenceKeyRow {
  licenceid: string;
  licencekey: string | null;
  licencekeyHash: string | null;
}

export type RowPlan =
  | { kind: "skip" }
  | { kind: "already"; setHash: string | null }
  | { kind: "convert"; licencekey: string; licencekeyHash: string }
  | { kind: "failed"; reason: string };

/**
 * Decide what the backfill does with one row. A key that is not in the
 * encrypted format is converted; an encrypted key only gets its hash when the
 * hash is missing. A stored value that cannot be decrypted is reported, never
 * touched.
 */
export function planRow(row: LicenceKeyRow): RowPlan {
  const stored = row.licencekey;
  if (stored === null || stored.trim() === "") return { kind: "skip" };

  if (!isEncrypted(stored)) {
    const sealed = sealLicenceKey(stored);
    return { kind: "convert", ...sealed };
  }

  if (row.licencekeyHash) return { kind: "already", setHash: null };
  try {
    const plain = decrypt(stored);
    if (plain === stored) {
      return { kind: "failed", reason: "no usable encryption key" };
    }
    return { kind: "already", setHash: hashLicenceKey(plain) };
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
