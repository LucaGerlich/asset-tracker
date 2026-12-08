import { describe, it, expect, vi, afterEach } from "vitest";
import { effectiveLimit } from "@/lib/effective-limit";
import { stubCloudMode } from "../../../tests/setup/cloud-mode";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("effectiveLimit", () => {
  it("is unlimited outside cloud mode whatever is stored", () => {
    vi.stubEnv("CONTROL_PLANE_SECRET", "");
    expect(effectiveLimit("assets", 5)).toBeNull();
    expect(effectiveLimit("users", 3)).toBeNull();
  });

  it("reads the stored column in cloud mode, with -1 as unlimited", () => {
    stubCloudMode();
    expect(effectiveLimit("assets", 100)).toBe(100);
    expect(effectiveLimit("users", 0)).toBe(0);
    expect(effectiveLimit("users", -1)).toBeNull();
    expect(effectiveLimit("assets", null)).toBeNull();
  });
});
