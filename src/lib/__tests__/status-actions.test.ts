// src/lib/__tests__/status-actions.test.ts
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("@/lib/prisma");

import {
  statusActionPatch,
  statusActionSchema,
  type StatusAction,
  type StatusFields,
} from "@/lib/control-plane/status-actions";
import { getOrgStatus } from "@/lib/org-suspension";

const NOW = new Date("2026-10-12T10:00:00.000Z");
const EARLIER = new Date("2026-10-01T00:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;

const active: StatusFields = { suspendedAt: null, lockedAt: null };
const suspended: StatusFields = { suspendedAt: EARLIER, lockedAt: null };
const locked: StatusFields = { suspendedAt: null, lockedAt: EARLIER };
const lockedAndSuspended: StatusFields = {
  suspendedAt: EARLIER,
  lockedAt: EARLIER,
};

describe("statusActionPatch: suspend", () => {
  it("starts the grace period for an active organization", () => {
    expect(statusActionPatch(active, "suspend", NOW)).toEqual({
      suspendedAt: NOW,
    });
  });

  it("is a no-op for a suspended organization, so the grace period is not restarted", () => {
    expect(statusActionPatch(suspended, "suspend", NOW)).toEqual({});
  });

  it("is a no-op for a locked organization", () => {
    expect(statusActionPatch(locked, "suspend", NOW)).toEqual({});
    expect(statusActionPatch(lockedAndSuspended, "suspend", NOW)).toEqual({});
  });
});

describe("statusActionPatch: lock", () => {
  it("sets lockedAt for an active organization", () => {
    expect(statusActionPatch(active, "lock", NOW)).toEqual({ lockedAt: NOW });
  });

  it("keeps a running suspension and only adds the lock", () => {
    expect(statusActionPatch(suspended, "lock", NOW)).toEqual({
      lockedAt: NOW,
    });
  });

  it("keeps the first lock time when it is already locked", () => {
    expect(statusActionPatch(locked, "lock", NOW)).toEqual({});
    expect(statusActionPatch(lockedAndSuspended, "lock", NOW)).toEqual({});
  });
});

describe("statusActionPatch: reactivate", () => {
  it("clears the lock", () => {
    expect(statusActionPatch(locked, "reactivate", NOW)).toEqual({
      lockedAt: null,
    });
  });

  it("clears the suspension", () => {
    expect(statusActionPatch(suspended, "reactivate", NOW)).toEqual({
      suspendedAt: null,
    });
  });

  it("clears both", () => {
    expect(statusActionPatch(lockedAndSuspended, "reactivate", NOW)).toEqual({
      lockedAt: null,
      suspendedAt: null,
    });
  });

  it("is a no-op for an active organization", () => {
    expect(statusActionPatch(active, "reactivate", NOW)).toEqual({});
  });
});

describe("statusActionPatch", () => {
  it.each<StatusAction>(["suspend", "lock", "reactivate"])(
    "is idempotent for %s: applying the patch again changes nothing",
    (action) => {
      for (const start of [active, suspended, locked, lockedAndSuspended]) {
        const once = { ...start, ...statusActionPatch(start, action, NOW) };
        expect(statusActionPatch(once, action, NOW)).toEqual({});
      }
    },
  );

  it("does not mutate its input", () => {
    const input: StatusFields = { suspendedAt: null, lockedAt: null };
    statusActionPatch(input, "lock", NOW);
    expect(input).toEqual({ suspendedAt: null, lockedAt: null });
  });
});

describe("the resulting status", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function statusAfter(start: StatusFields, action: StatusAction) {
    const next = { ...start, ...statusActionPatch(start, action, NOW) };
    return getOrgStatus({ isActive: true, ...next });
  }

  it("suspend makes an active organization read-only", () => {
    expect(statusAfter(active, "suspend")).toBe("read_only");
  });

  it("lock locks out an active and a suspended organization", () => {
    expect(statusAfter(active, "lock")).toBe("locked_out");
    expect(statusAfter(suspended, "lock")).toBe("locked_out");
  });

  it("reactivate returns a locked, suspended or locked-out organization to active", () => {
    expect(statusAfter(locked, "reactivate")).toBe("active");
    expect(statusAfter(suspended, "reactivate")).toBe("active");
    expect(statusAfter(lockedAndSuspended, "reactivate")).toBe("active");
    expect(
      statusAfter(
        { suspendedAt: new Date(NOW.getTime() - 30 * DAY_MS), lockedAt: null },
        "reactivate",
      ),
    ).toBe("active");
  });

  it("does not touch the operator-owned isActive flag", () => {
    const next = {
      ...locked,
      ...statusActionPatch(locked, "reactivate", NOW),
    };
    expect(getOrgStatus({ isActive: false, ...next })).toBe("locked_out");
  });

  it("keeps a lock in force when the legacy billing path clears suspendedAt", () => {
    // The Stripe webhook writes suspendedAt: null on payment success.
    expect(
      getOrgStatus({ isActive: true, suspendedAt: null, lockedAt: EARLIER }),
    ).toBe("locked_out");
  });
});

describe("statusActionSchema", () => {
  it.each(["suspend", "lock", "reactivate"])("accepts %s", (action) => {
    expect(statusActionSchema.parse({ action })).toEqual({ action });
  });

  it.each([
    ["an unknown action", { action: "delete" }],
    ["a missing action", {}],
    ["a non-string action", { action: 1 }],
    ["an extra key", { action: "lock", force: true }],
    ["null", null],
  ])("rejects %s", (_name, body) => {
    expect(statusActionSchema.safeParse(body).success).toBe(false);
  });
});
