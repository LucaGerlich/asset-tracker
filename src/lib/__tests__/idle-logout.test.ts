import { describe, it, expect } from "vitest";
import {
  IDLE_WARNING_SECONDS,
  afterFailedSignOut,
  effectiveLastActivity,
  idleState,
} from "@/lib/idle-logout";

const MINUTE = 60_000;
const NOW = 1_700_000_000_000;

describe("idleState", () => {
  it("is always active when the setting is off", () => {
    expect(idleState(NOW, NOW - 10_000 * MINUTE, 0)).toBe("active");
    expect(idleState(NOW, 0, 0)).toBe("active");
  });

  it("is active before the warning window", () => {
    const lastActivity = NOW - (30 * MINUTE - IDLE_WARNING_SECONDS * 1000 - 1);
    expect(idleState(NOW, lastActivity, 30)).toBe("active");
  });

  it("warns inside the last 60 seconds", () => {
    const atWarning = NOW - (30 * MINUTE - IDLE_WARNING_SECONDS * 1000);
    expect(idleState(NOW, atWarning, 30)).toBe("warning");
    expect(idleState(NOW, NOW - (30 * MINUTE - 1), 30)).toBe("warning");
  });

  it("expires at and after the limit", () => {
    expect(idleState(NOW, NOW - 30 * MINUTE, 30)).toBe("expired");
    expect(idleState(NOW, NOW - 31 * MINUTE, 30)).toBe("expired");
  });

  it("treats a last activity in the future as active", () => {
    expect(idleState(NOW, NOW + 5 * MINUTE, 30)).toBe("active");
  });

  it("warns from the first second when the limit is one minute", () => {
    expect(idleState(NOW, NOW, 1)).toBe("warning");
    expect(idleState(NOW, NOW - MINUTE, 1)).toBe("expired");
  });
});

describe("effectiveLastActivity", () => {
  const sessionStart = NOW - 10 * MINUTE;

  it("is now when nothing is stored, whatever the session start is", () => {
    expect(effectiveLastActivity(null, sessionStart, NOW)).toBe(NOW);
    expect(effectiveLastActivity(null, NOW - 900 * MINUTE, NOW)).toBe(NOW);
  });

  it("uses the session start when the stored time is older (re-login)", () => {
    expect(effectiveLastActivity(NOW - 500 * MINUTE, sessionStart, NOW)).toBe(
      sessionStart,
    );
  });

  it("uses the stored time when it is newer than the session start", () => {
    const stored = NOW - 2 * MINUTE;
    expect(effectiveLastActivity(stored, sessionStart, NOW)).toBe(stored);
  });

  it("treats garbage and future stored values as missing", () => {
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, NOW + MINUTE]) {
      expect(effectiveLastActivity(bad, sessionStart, NOW)).toBe(NOW);
    }
  });

  it("uses the stored time when there is no session start", () => {
    expect(effectiveLastActivity(NOW - MINUTE, null, NOW)).toBe(NOW - MINUTE);
  });

  it("is now when both are missing", () => {
    expect(effectiveLastActivity(null, null, NOW)).toBe(NOW);
    expect(effectiveLastActivity(Number.NaN, null, NOW)).toBe(NOW);
  });
});

describe("afterFailedSignOut", () => {
  it("leaves when the session is already gone", () => {
    expect(afterFailedSignOut(false)).toBe("leave");
  });

  it("retries while a session still exists", () => {
    expect(afterFailedSignOut(true)).toBe("retry");
  });
});
