import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

const KEY_A =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const KEY_B =
  "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210";

async function freshImport() {
  vi.resetModules();
  return import("@/lib/licence-key");
}

describe("licence-key", () => {
  const original = process.env.ENCRYPTION_KEY;
  beforeEach(() => {
    process.env.ENCRYPTION_KEY = KEY_A;
  });
  afterEach(() => {
    if (original === undefined) delete process.env.ENCRYPTION_KEY;
    else process.env.ENCRYPTION_KEY = original;
    vi.unstubAllEnvs();
  });

  it("seals and opens a key (round trip)", async () => {
    const { sealLicenceKey, openLicenceKey } = await freshImport();
    const sealed = sealLicenceKey("  ABCD-EFGH-1234 ");
    expect(sealed.licencekey).not.toContain("ABCD");
    expect(sealed.licencekeyHash).toMatch(/^[0-9a-f]{64}$/);
    expect(openLicenceKey(sealed.licencekey)).toBe("ABCD-EFGH-1234");
  });

  it("hashes equal keys equally and different keys differently", async () => {
    const { sealLicenceKey } = await freshImport();
    expect(sealLicenceKey("K-1 ").licencekeyHash).toBe(
      sealLicenceKey("K-1").licencekeyHash,
    );
    expect(sealLicenceKey("K-1").licencekeyHash).not.toBe(
      sealLicenceKey("K-2").licencekeyHash,
    );
  });

  it("depends on the encryption key for the hash", async () => {
    const { hashLicenceKey } = await freshImport();
    const a = hashLicenceKey("K-1");
    process.env.ENCRYPTION_KEY = KEY_B;
    expect(hashLicenceKey("K-1")).not.toBe(a);
  });

  it("returns a legacy plaintext value unchanged", async () => {
    const { openLicenceKey } = await freshImport();
    expect(openLicenceKey("LEGACY-KEY-0001")).toBe("LEGACY-KEY-0001");
  });

  it("returns null for null and for a value that cannot be decrypted", async () => {
    const { sealLicenceKey, openLicenceKey } = await freshImport();
    const sealed = sealLicenceKey("SECRET-KEY-9999");
    expect(openLicenceKey(null)).toBeNull();
    process.env.ENCRYPTION_KEY = KEY_B;
    expect(openLicenceKey(sealed.licencekey)).toBeNull();
    delete process.env.ENCRYPTION_KEY;
    expect(openLicenceKey(sealed.licencekey)).toBeNull();
  });

  it("shows the last four characters only of keys with at least 12 characters", async () => {
    const { maskLicenceKey } = await freshImport();
    expect(maskLicenceKey("ABCD-EFGH-1234")).toBe("••••1234");
    expect(maskLicenceKey("123456789012")).toBe("••••9012");
    expect(maskLicenceKey("12345678901")).toBe("••••");
    expect(maskLicenceKey("abc")).toBe("••••");
    expect(maskLicenceKey(null)).toBeNull();
  });

  it("recognises masked and unavailable markers as non-keys", async () => {
    const { isMaskedLicenceKey, maskLicenceKey, LICENCE_KEY_UNAVAILABLE } =
      await freshImport();
    expect(isMaskedLicenceKey("••••1234")).toBe(true);
    expect(isMaskedLicenceKey("  ••••")).toBe(true);
    expect(isMaskedLicenceKey(maskLicenceKey("ABCD-EFGH-1234") as string)).toBe(
      true,
    );
    expect(isMaskedLicenceKey(LICENCE_KEY_UNAVAILABLE)).toBe(true);
    expect(isMaskedLicenceKey("ABCD-EFGH-1234")).toBe(false);
    expect(isMaskedLicenceKey("AB••••CD")).toBe(false);
  });

  it("presents a stored but unreadable key as unavailable", async () => {
    const { sealLicenceKey, presentLicenceKey, LICENCE_KEY_UNAVAILABLE } =
      await freshImport();
    const { licencekey } = sealLicenceKey("ABCD-EFGH-1234");
    process.env.ENCRYPTION_KEY = KEY_B;
    expect(presentLicenceKey(licencekey, true)).toBe(LICENCE_KEY_UNAVAILABLE);
    expect(presentLicenceKey(licencekey, false)).toBe(LICENCE_KEY_UNAVAILABLE);
    expect(presentLicenceKey(null, true)).toBeNull();
    expect(presentLicenceKey("", true)).toBeNull();
  });

  it("presents the full key only to viewers and masks it otherwise", async () => {
    const { sealLicenceKey, presentLicenceKey } = await freshImport();
    const { licencekey } = sealLicenceKey("ABCD-EFGH-1234");
    expect(presentLicenceKey(licencekey, true)).toBe("ABCD-EFGH-1234");
    expect(presentLicenceKey(licencekey, false)).toBe("••••1234");
    expect(presentLicenceKey("LEGACY-0042-X", false)).toBe("••••42-X");
    expect(presentLicenceKey(null, true)).toBeNull();
  });

  it("presents null for an unreadable key without throwing", async () => {
    const { sealLicenceKey, presentLicenceKey } = await freshImport();
    const { licencekey } = sealLicenceKey("ABCD-EFGH-1234");
    process.env.ENCRYPTION_KEY = KEY_B;
    expect(presentLicenceKey(licencekey, true)).not.toContain("ABCD");
    expect(presentLicenceKey(licencekey, false)).not.toContain("ABCD");
  });

  it.each([
    [[], false, false],
    [["license:view"], false, false],
    [["license:edit"], true, true],
    [["license:assign"], false, true],
    [["user:view"], false, true],
  ])(
    "lets somebody with %j see key %s and holder %s",
    async (held, key, holder) => {
      const { licenceRights } = await freshImport();
      expect(
        licenceRights({ isAdmin: false, permissions: new Set<string>(held) }),
      ).toEqual({ key, holder });
    },
  );

  it("lets administrators see both", async () => {
    const { licenceRights } = await freshImport();
    expect(
      licenceRights({ isAdmin: true, permissions: new Set<string>() }),
    ).toEqual({ key: true, holder: true });
  });

  it("leaves the holder's address out for who may not see it", async () => {
    const { presentLicenceRow } = await freshImport();
    const row = { licencekey: null, licensedtoemail: "it@example.com" };
    expect(
      presentLicenceRow(row, { key: true, holder: false }),
    ).not.toHaveProperty("licensedtoemail");
    expect(presentLicenceRow(row, { key: false, holder: true })).toHaveProperty(
      "licensedtoemail",
      "it@example.com",
    );
  });

  it("refuses to hash without a key in production", async () => {
    const { hashLicenceKey } = await freshImport();
    delete process.env.ENCRYPTION_KEY;
    vi.stubEnv("NODE_ENV", "production");
    expect(() => hashLicenceKey("K-1")).toThrow(/ENCRYPTION_KEY/);
  });
});
