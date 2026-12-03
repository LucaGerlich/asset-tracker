import { describe, it, expect, beforeEach } from "vitest";
import {
  describeDatabase,
  planRow,
} from "../../../scripts/lib/encrypt-licence-keys";
import { openLicenceKey, sealLicenceKey } from "@/lib/licence-key";

beforeEach(() => {
  process.env.ENCRYPTION_KEY =
    "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
});

const base = { licenceid: "id", licencekeyHash: null };

describe("planRow", () => {
  it("skips rows without a key", () => {
    expect(planRow({ ...base, licencekey: null })).toEqual({ kind: "skip" });
    expect(planRow({ ...base, licencekey: " " })).toEqual({ kind: "skip" });
  });

  it("converts a plaintext key", () => {
    const plan = planRow({ ...base, licencekey: "ABCD-1234" });
    expect(plan.kind).toBe("convert");
    if (plan.kind === "convert") {
      expect(openLicenceKey(plan.licencekey)).toBe("ABCD-1234");
      expect(plan.licencekeyHash).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it("converts nothing on a second pass", () => {
    const sealed = sealLicenceKey("ABCD-1234");
    expect(planRow({ ...base, ...sealed })).toEqual({
      kind: "already",
      setHash: null,
    });
  });

  it("only fills a missing hash on an encrypted key", () => {
    const sealed = sealLicenceKey("ABCD-1234");
    const plan = planRow({ ...base, licencekey: sealed.licencekey });
    expect(plan).toEqual({ kind: "already", setHash: sealed.licencekeyHash });
  });

  it("reports an encrypted key it cannot decrypt without touching it", () => {
    const sealed = sealLicenceKey("ABCD-1234");
    process.env.ENCRYPTION_KEY =
      "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210";
    expect(planRow({ ...base, licencekey: sealed.licencekey }).kind).toBe(
      "failed",
    );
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
