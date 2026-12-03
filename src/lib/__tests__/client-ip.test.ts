import { describe, it, expect, afterEach, vi } from "vitest";
import {
  CLIENT_IP_HEADER,
  getClientIp,
  getTrustedProxyHops,
  resolveClientIp,
} from "@/lib/client-ip";

function headersWith(entries: Record<string, string>): Headers {
  return new Headers(entries);
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("resolveClientIp", () => {
  it("takes the entry the single trusted proxy appended (hops 1)", () => {
    const headers = headersWith({ "x-forwarded-for": "203.0.113.5" });
    expect(resolveClientIp(headers, 1)).toBe("203.0.113.5");
  });

  it("ignores entries a client prepended (hops 1)", () => {
    const headers = headersWith({
      "x-forwarded-for": "6.6.6.6, 1.1.1.1, 203.0.113.5",
    });
    expect(resolveClientIp(headers, 1)).toBe("203.0.113.5");
  });

  it("counts from the right with two trusted proxies (hops 2)", () => {
    const headers = headersWith({
      "x-forwarded-for": "6.6.6.6, 203.0.113.5, 10.0.0.1",
    });
    expect(resolveClientIp(headers, 2)).toBe("203.0.113.5");
  });

  it("returns unknown when the chain is shorter than configured", () => {
    const headers = headersWith({ "x-forwarded-for": "203.0.113.5" });
    expect(resolveClientIp(headers, 3)).toBe("unknown");
    expect(resolveClientIp(headers, 2)).toBe("unknown");
    expect(resolveClientIp(headers, 1)).toBe("203.0.113.5");
  });

  it("ignores the header completely with hops 0", () => {
    const headers = headersWith({ "x-forwarded-for": "203.0.113.5" });
    expect(resolveClientIp(headers, 0)).toBe("unknown");
  });

  it("does not trust x-real-ip", () => {
    const headers = headersWith({ "x-real-ip": "6.6.6.6" });
    expect(resolveClientIp(headers, 1)).toBe("unknown");
  });

  it("returns unknown without the header or with an empty one", () => {
    expect(resolveClientIp(new Headers(), 1)).toBe("unknown");
    expect(resolveClientIp(headersWith({ "x-forwarded-for": " , " }), 1)).toBe(
      "unknown",
    );
  });

  it("reads the hop count from TRUSTED_PROXY_HOPS by default", () => {
    vi.stubEnv("TRUSTED_PROXY_HOPS", "2");
    const headers = headersWith({
      "x-forwarded-for": "6.6.6.6, 203.0.113.5, 10.0.0.1",
    });
    expect(resolveClientIp(headers)).toBe("203.0.113.5");
  });
});

describe("getTrustedProxyHops", () => {
  it("defaults to 1 and rejects invalid values", () => {
    expect(getTrustedProxyHops()).toBe(1);
    for (const bad of ["", "abc", "-1", "1.5", "99"]) {
      vi.stubEnv("TRUSTED_PROXY_HOPS", bad);
      expect(getTrustedProxyHops()).toBe(1);
    }
  });

  it("accepts 0 and small positive integers", () => {
    vi.stubEnv("TRUSTED_PROXY_HOPS", "0");
    expect(getTrustedProxyHops()).toBe(0);
    vi.stubEnv("TRUSTED_PROXY_HOPS", "3");
    expect(getTrustedProxyHops()).toBe(3);
  });
});

describe("getClientIp", () => {
  it("ignores a client-sent x-client-ip and follows x-forwarded-for", () => {
    const headers = headersWith({
      [CLIENT_IP_HEADER]: "9.9.9.9",
      "x-forwarded-for": "6.6.6.6, 203.0.113.5",
      "x-real-ip": "7.7.7.7",
    });
    expect(getClientIp(headers)).toBe("203.0.113.5");
  });

  it("applies the hops rule", () => {
    vi.stubEnv("TRUSTED_PROXY_HOPS", "2");
    const headers = headersWith({
      "x-forwarded-for": "6.6.6.6, 203.0.113.5, 10.0.0.1",
    });
    expect(getClientIp(headers)).toBe("203.0.113.5");
  });

  it("returns unknown with only x-client-ip", () => {
    expect(getClientIp(headersWith({ [CLIENT_IP_HEADER]: "9.9.9.9" }))).toBe(
      "unknown",
    );
  });
});
