import { describe, it, expect, vi, afterEach } from "vitest";
import { controlPlaneSecrets, deriveKey } from "@/lib/control-plane/keys";

// 48 characters, fixed so the vectors below stay comparable with the control
// plane's own test suite.
const SECRET = "0123456789abcdef0123456789abcdef0123456789abcdef";

const EVENTS_KEY_HEX =
  "6978ee15720fa8268872794d31ab7943a577216fd1073fc06af7ebf6ab16a93c";
const HANDOFF_KEY_HEX =
  "49954b70ca3f5ffbf1006955ff1930eeb95882d407302281d0167b519b5dead7";

function hex(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("hex");
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("deriveKey", () => {
  it("derives the events key (HKDF-SHA256, empty salt, info asset-tracker/events-v1)", () => {
    expect(hex(deriveKey("events-v1", SECRET))).toBe(EVENTS_KEY_HEX);
  });

  it("derives the handoff key (info asset-tracker/handoff-v1)", () => {
    expect(hex(deriveKey("handoff-v1", SECRET))).toBe(HANDOFF_KEY_HEX);
  });

  it("returns 32 bytes as a Uint8Array", () => {
    const key = deriveKey("events-v1", SECRET);
    expect(key).toBeInstanceOf(Uint8Array);
    expect(key).toHaveLength(32);
  });

  it("is deterministic and differs per secret", () => {
    expect(hex(deriveKey("events-v1", SECRET))).toBe(
      hex(deriveKey("events-v1", SECRET)),
    );
    expect(hex(deriveKey("events-v1", `${SECRET}x`))).not.toBe(EVENTS_KEY_HEX);
  });

  it("uses CONTROL_PLANE_SECRET when no secret is passed", () => {
    vi.stubEnv("CONTROL_PLANE_SECRET", SECRET);

    expect(hex(deriveKey("events-v1"))).toBe(EVENTS_KEY_HEX);
  });

  it("reads the environment on every call", () => {
    vi.stubEnv("CONTROL_PLANE_SECRET", SECRET);
    const first = hex(deriveKey("handoff-v1"));
    vi.stubEnv("CONTROL_PLANE_SECRET", `${SECRET}rotated`);

    expect(hex(deriveKey("handoff-v1"))).not.toBe(first);
  });

  it("throws when the secret is unset", () => {
    vi.stubEnv("CONTROL_PLANE_SECRET", "");

    expect(() => deriveKey("events-v1")).toThrow(
      "CONTROL_PLANE_SECRET is not set",
    );
  });

  it("throws for an empty secret passed explicitly", () => {
    expect(() => deriveKey("handoff-v1", "")).toThrow(
      "CONTROL_PLANE_SECRET is not set",
    );
  });
});

describe("controlPlaneSecrets", () => {
  it("lists the current secret first, then the previous one", () => {
    expect(
      controlPlaneSecrets({
        CONTROL_PLANE_SECRET: "current",
        CONTROL_PLANE_SECRET_PREVIOUS: "previous",
      }),
    ).toEqual(["current", "previous"]);
  });

  it("omits an unset or empty previous secret", () => {
    expect(controlPlaneSecrets({ CONTROL_PLANE_SECRET: "current" })).toEqual([
      "current",
    ]);
    expect(
      controlPlaneSecrets({
        CONTROL_PLANE_SECRET: "current",
        CONTROL_PLANE_SECRET_PREVIOUS: "",
      }),
    ).toEqual(["current"]);
  });

  it("returns nothing when neither secret is set", () => {
    expect(controlPlaneSecrets({})).toEqual([]);
    expect(
      controlPlaneSecrets({
        CONTROL_PLANE_SECRET: "",
        CONTROL_PLANE_SECRET_PREVIOUS: "",
      }),
    ).toEqual([]);
  });

  it("reads process.env by default", () => {
    vi.stubEnv("CONTROL_PLANE_SECRET", "from-env");
    vi.stubEnv("CONTROL_PLANE_SECRET_PREVIOUS", "");

    expect(controlPlaneSecrets()).toEqual(["from-env"]);
  });
});
