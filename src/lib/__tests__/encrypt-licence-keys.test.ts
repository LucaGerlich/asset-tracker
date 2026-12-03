import { describe, it, expect, beforeEach } from "vitest";
import {
  assertBackfillConfirmed,
  describeDatabase,
  hashSlot,
  planRow,
} from "../../../scripts/lib/encrypt-licence-keys";
import { openLicenceKey, sealLicenceKey } from "@/lib/licence-key";

beforeEach(() => {
  process.env.ENCRYPTION_KEY =
    "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
});

const base = { licenceid: "id", organizationId: "org-1", licencekeyHash: null };
const none: ReadonlySet<string> = new Set();

describe("planRow", () => {
  it("skips rows without a key", () => {
    expect(planRow({ ...base, licencekey: null }, none)).toEqual({
      kind: "skip",
    });
    expect(planRow({ ...base, licencekey: " " }, none)).toEqual({
      kind: "skip",
    });
  });

  it("converts a plaintext key", () => {
    const plan = planRow({ ...base, licencekey: "ABCD-1234" }, none);
    expect(plan.kind).toBe("convert");
    if (plan.kind === "convert") {
      expect(openLicenceKey(plan.licencekey)).toBe("ABCD-1234");
      expect(plan.licencekeyHash).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it("converts nothing on a second pass", () => {
    const sealed = sealLicenceKey("ABCD-1234");
    expect(planRow({ ...base, ...sealed }, none)).toEqual({
      kind: "already",
      setHash: null,
    });
  });

  it("only fills a missing hash on an encrypted key", () => {
    const sealed = sealLicenceKey("ABCD-1234");
    const plan = planRow({ ...base, licencekey: sealed.licencekey }, none);
    expect(plan).toEqual({ kind: "already", setHash: sealed.licencekeyHash });
  });

  it("reports an encrypted key it cannot decrypt without touching it", () => {
    const sealed = sealLicenceKey("ABCD-1234");
    process.env.ENCRYPTION_KEY =
      "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210";
    expect(planRow({ ...base, licencekey: sealed.licencekey }, none).kind).toBe(
      "failed",
    );
  });
});

describe("duplicate keys", () => {
  it("encrypts a plaintext duplicate without a hash", () => {
    const hash = sealLicenceKey("ABCD-1234").licencekeyHash;
    const taken = new Set([hashSlot("org-1", hash)]);
    const plan = planRow({ ...base, licencekey: "ABCD-1234 " }, taken);
    expect(plan.kind).toBe("convert");
    if (plan.kind === "convert") {
      expect(plan.licencekeyHash).toBeNull();
      expect(openLicenceKey(plan.licencekey)).toBe("ABCD-1234");
    }
  });

  it("does not treat the same key in another organisation as a duplicate", () => {
    const hash = sealLicenceKey("ABCD-1234").licencekeyHash;
    const taken = new Set([hashSlot("org-2", hash)]);
    const plan = planRow({ ...base, licencekey: "ABCD-1234" }, taken);
    expect(plan).toMatchObject({ kind: "convert", licencekeyHash: hash });
  });

  it("leaves an encrypted row without hash alone when the hash is taken", () => {
    const sealed = sealLicenceKey("ABCD-1234");
    const taken = new Set([hashSlot("org-1", sealed.licencekeyHash)]);
    expect(planRow({ ...base, licencekey: sealed.licencekey }, taken)).toEqual({
      kind: "already",
      setHash: null,
    });
  });
});

describe("assertBackfillConfirmed", () => {
  it("refuses when the variable is missing or not exactly yes", () => {
    expect(() => assertBackfillConfirmed({})).toThrow(
      /LICENCE_KEY_BACKFILL_CONFIRM=yes/,
    );
    for (const value of ["", "YES", "true", "1", "yes "]) {
      expect(() =>
        assertBackfillConfirmed({ LICENCE_KEY_BACKFILL_CONFIRM: value }),
      ).toThrow();
    }
  });

  it("passes with yes", () => {
    expect(() =>
      assertBackfillConfirmed({ LICENCE_KEY_BACKFILL_CONFIRM: "yes" }),
    ).not.toThrow();
  });
});

describe("describeDatabase", () => {
  it("prints host, port and database without credentials", () => {
    expect(describeDatabase("postgresql://u:secret@db.example:6543/app")).toBe(
      "db.example:6543/app",
    );
    expect(describeDatabase("postgres://u:p@h/app")).toBe("h:5432/app");
  });

  it("does not echo an invalid value", () => {
    expect(() => describeDatabase("not a url with secret")).toThrow(
      "DATABASE_URL is not a valid URL",
    );
  });
});
