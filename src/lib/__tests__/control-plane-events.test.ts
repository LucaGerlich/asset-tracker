import { createHmac, hkdfSync } from "node:crypto";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  TEST_CONTROL_PLANE_SECRET,
  stubCloudMode,
} from "../../../tests/setup/cloud-mode";

vi.mock("@/lib/logger");
vi.mock("@/lib/prisma");

// `after()` only works inside a request scope. The mock records what was
// scheduled so a test can run it, or makes `after` throw like it does in a
// script.
const afterMock = vi.hoisted(() => ({
  scheduled: [] as Array<() => unknown>,
  failWith: null as Error | null,
}));
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: (task: () => unknown) => {
    if (afterMock.failWith) throw afterMock.failWith;
    afterMock.scheduled.push(task);
  },
}));

import { logger } from "@/lib/logger";
import prisma from "@/lib/prisma";
import {
  deliverEvent,
  notifyOrgCreated,
  signEvent,
  type OrgCreatedPayload,
} from "@/lib/control-plane/events";

const mockPrisma = vi.mocked(prisma, true);
const mockLogger = vi.mocked(logger, true);

const URL_OK = "https://control.example.com/hooks/org-created";
const BODY = '{"id":"o1"}';

const ORG = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Acme",
  slug: "acme",
  createdAt: new Date("2026-10-12T08:00:00.000Z"),
};

function eventsKey(): Uint8Array {
  return new Uint8Array(
    hkdfSync(
      "sha256",
      TEST_CONTROL_PLANE_SECRET,
      "",
      "asset-tracker/events-v1",
      32,
    ),
  );
}

function response(status: number): Response {
  return new Response(null, { status });
}

function fakeFetch(...results: Array<Response | Error>) {
  const queue = [...results];
  return vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => {
    const next = queue.shift();
    if (!next) throw new Error("fetch called more often than expected");
    if (next instanceof Error) throw next;
    return next;
  });
}

function sentHeaders(
  fetchImpl: ReturnType<typeof fakeFetch>,
  call = 0,
): Record<string, string> {
  return fetchImpl.mock.calls[call][1]?.headers as Record<string, string>;
}

async function runScheduled(): Promise<void> {
  const tasks = afterMock.scheduled.splice(0);
  await Promise.all(tasks.map((task) => task()));
}

beforeEach(() => {
  vi.clearAllMocks();
  afterMock.scheduled.length = 0;
  afterMock.failWith = null;
  mockPrisma.user.findMany.mockResolvedValue([]);
  stubCloudMode();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("signEvent", () => {
  it("matches the fixed test vector", () => {
    const key = Uint8Array.from({ length: 32 }, (_, index) => index);

    expect(signEvent(BODY, "1760256000", key)).toBe(
      "sha256=dd0c9fd70a374b2337078ed0e6928e2e0f9449546b58eddfb1586053e9444693",
    );
  });

  it("signs the timestamp, a dot and the raw body", () => {
    const key = eventsKey();
    const expected = createHmac("sha256", key)
      .update(`1700000000.${BODY}`)
      .digest("hex");

    expect(signEvent(BODY, "1700000000", key)).toBe(`sha256=${expected}`);
  });

  it("changes with the body, the timestamp and the key", () => {
    const key = eventsKey();
    const base = signEvent(BODY, "1700000000", key);

    expect(signEvent('{"id":"o2"}', "1700000000", key)).not.toBe(base);
    expect(signEvent(BODY, "1700000001", key)).not.toBe(base);
    expect(signEvent(BODY, "1700000000", new Uint8Array(32))).not.toBe(base);
  });
});

describe("deliverEvent", () => {
  it("posts the raw body once with the signed headers", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-12T08:00:00.000Z"));
    const fetchImpl = fakeFetch(response(200));
    const sleep = vi.fn(async () => undefined);

    const delivered = await deliverEvent(URL_OK, BODY, { fetchImpl, sleep });

    expect(delivered).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(URL_OK);
    expect(init?.method).toBe("POST");
    expect(init?.body).toBe(BODY);
    expect(init?.redirect).toBe("manual");
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    const headers = sentHeaders(fetchImpl);
    const timestamp = String(Math.floor(Date.now() / 1000));
    expect(headers["content-type"]).toBe("application/json");
    expect(headers["x-timestamp"]).toBe(timestamp);
    expect(headers["x-event-id"]).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    const expected = createHmac("sha256", eventsKey())
      .update(`${timestamp}.${BODY}`)
      .digest("hex");
    expect(headers["x-signature"]).toBe(`sha256=${expected}`);
  });

  it("gives every attempt a 5 second timeout", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");

    await deliverEvent(URL_OK, BODY, {
      fetchImpl: fakeFetch(response(200)),
      sleep: async () => undefined,
    });

    expect(timeout).toHaveBeenCalledWith(5_000);
  });

  it("retries 5xx, 429 and 408 with a pause of 500 ms then 1000 ms", async () => {
    const fetchImpl = fakeFetch(response(503), response(429), response(200));
    const sleep = vi.fn(async () => undefined);

    const delivered = await deliverEvent(URL_OK, BODY, { fetchImpl, sleep });

    expect(delivered).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(sleep.mock.calls).toEqual([[500], [1000]]);
  });

  it("retries a request timeout (408)", async () => {
    const fetchImpl = fakeFetch(response(408), response(204));

    const delivered = await deliverEvent(URL_OK, BODY, {
      fetchImpl,
      sleep: async () => undefined,
    });

    expect(delivered).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("retries network errors and timeouts", async () => {
    const timeoutError = new DOMException("timed out", "TimeoutError");
    const fetchImpl = fakeFetch(
      new TypeError("fetch failed"),
      timeoutError,
      response(200),
    );

    const delivered = await deliverEvent(URL_OK, BODY, {
      fetchImpl,
      sleep: async () => undefined,
    });

    expect(delivered).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it("gives up after three attempts and does not sleep after the last", async () => {
    const fetchImpl = fakeFetch(response(500), response(500), response(500));
    const sleep = vi.fn(async () => undefined);

    const delivered = await deliverEvent(URL_OK, BODY, { fetchImpl, sleep });

    expect(delivered).toBe(false);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(sleep).toHaveBeenCalledTimes(2);
  });

  it.each([400, 401, 403, 404, 410, 422])(
    "does not retry a %s",
    async (status) => {
      const fetchImpl = fakeFetch(response(status));
      const sleep = vi.fn(async () => undefined);

      const delivered = await deliverEvent(URL_OK, BODY, { fetchImpl, sleep });

      expect(delivered).toBe(false);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      expect(sleep).not.toHaveBeenCalled();
    },
  );

  it("treats a redirect as a failure and does not follow or retry it", async () => {
    const fetchImpl = fakeFetch(
      new Response(null, {
        status: 302,
        headers: { location: "https://elsewhere.example.com/" },
      }),
    );

    const delivered = await deliverEvent(URL_OK, BODY, {
      fetchImpl,
      sleep: async () => undefined,
    });

    expect(delivered).toBe(false);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("keeps the event id, the timestamp and the signature across retries", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-12T08:00:00.000Z"));
    const fetchImpl = fakeFetch(response(500), response(500), response(200));
    // Each pause moves the clock on, so a timestamp computed per attempt
    // would differ between the calls.
    const sleep = vi.fn(async (ms: number) => {
      vi.setSystemTime(Date.now() + ms + 5_000);
    });

    await deliverEvent(URL_OK, BODY, { fetchImpl, sleep });

    const [first, second, third] = [0, 1, 2].map((call) =>
      sentHeaders(fetchImpl, call),
    );
    expect(second).toEqual(first);
    expect(third).toEqual(first);
    expect(fetchImpl.mock.calls.map((call) => call[1]?.body)).toEqual([
      BODY,
      BODY,
      BODY,
    ]);
  });

  it("logs every failed attempt with its number and the log context", async () => {
    const fetchImpl = fakeFetch(
      response(502),
      new TypeError("fetch failed"),
      response(500),
    );

    await deliverEvent(URL_OK, BODY, {
      fetchImpl,
      sleep: async () => undefined,
      logContext: { orgId: ORG.id },
    });

    expect(mockLogger.warn).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        orgId: ORG.id,
        attempt: 1,
        status: 502,
        target: "https://control.example.com",
      }),
    );
    expect(mockLogger.warn).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ orgId: ORG.id, attempt: 2, status: null }),
    );
    expect(mockLogger.error).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ orgId: ORG.id, attempt: 3, status: 500 }),
    );
  });

  it("never logs the path of the receiver URL", async () => {
    await deliverEvent("https://control.example.com/hooks/secret-path", BODY, {
      fetchImpl: fakeFetch(response(400)),
      sleep: async () => undefined,
    });

    const logged = JSON.stringify([
      ...mockLogger.warn.mock.calls,
      ...mockLogger.error.mock.calls,
    ]);
    expect(logged).not.toContain("secret-path");
  });

  it("fails without any attempt for an invalid URL", async () => {
    const fetchImpl = fakeFetch(response(200));

    const delivered = await deliverEvent("not a url", BODY, { fetchImpl });

    expect(delivered).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(mockLogger.error).toHaveBeenCalled();
  });

  it("fails without any attempt when the secret is unset", async () => {
    vi.stubEnv("CONTROL_PLANE_SECRET", "");
    const fetchImpl = fakeFetch(response(200));

    const delivered = await deliverEvent(URL_OK, BODY, { fetchImpl });

    expect(delivered).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("uses the global fetch by default", async () => {
    const globalFetch = fakeFetch(response(200));
    vi.stubGlobal("fetch", globalFetch);

    const delivered = await deliverEvent(URL_OK, BODY);

    expect(delivered).toBe(true);
    expect(globalFetch).toHaveBeenCalledTimes(1);
  });
});

describe("notifyOrgCreated", () => {
  beforeEach(() => {
    vi.stubEnv("CONTROL_PLANE_WEBHOOK_URL", URL_OK);
  });

  it("schedules the delivery with after() and sends nothing before it runs", () => {
    const fetchImpl = fakeFetch(response(200));
    vi.stubGlobal("fetch", fetchImpl);

    notifyOrgCreated(ORG);

    expect(afterMock.scheduled).toHaveLength(1);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(mockPrisma.user.findMany).not.toHaveBeenCalled();
  });

  it("sends the signed org.created payload with the billing contact", async () => {
    mockPrisma.user.findMany.mockResolvedValue([
      {
        organizationId: ORG.id,
        userid: "user-1",
        email: "admin@acme.test",
        emailVerified: false,
      },
    ] as never);
    const fetchImpl = fakeFetch(response(200));
    vi.stubGlobal("fetch", fetchImpl);

    notifyOrgCreated(ORG);
    await runScheduled();

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0][0]).toBe(URL_OK);
    const body = fetchImpl.mock.calls[0][1]?.body as string;
    const payload: OrgCreatedPayload = JSON.parse(body);
    expect(payload).toEqual({
      id: ORG.id,
      name: "Acme",
      slug: "acme",
      createdAt: "2026-10-12T08:00:00.000Z",
      billingContact: {
        userId: "user-1",
        email: "admin@acme.test",
        emailVerified: false,
      },
    });
    const headers = sentHeaders(fetchImpl);
    expect(headers["x-signature"]).toBe(
      signEvent(body, headers["x-timestamp"], eventsKey()),
    );
  });

  it("looks the billing contact up inside the scheduled task, for this org only", async () => {
    vi.stubGlobal("fetch", fakeFetch(response(200)));

    notifyOrgCreated(ORG);
    expect(mockPrisma.user.findMany).not.toHaveBeenCalled();
    await runScheduled();

    expect(mockPrisma.user.findMany).toHaveBeenCalledTimes(1);
    expect(mockPrisma.user.findMany.mock.calls[0][0]?.where).toMatchObject({
      organizationId: { in: [ORG.id] },
    });
  });

  it("sends billingContact null for an organization without an admin", async () => {
    const fetchImpl = fakeFetch(response(200));
    vi.stubGlobal("fetch", fetchImpl);

    notifyOrgCreated(ORG);
    await runScheduled();

    const payload = JSON.parse(fetchImpl.mock.calls[0][1]?.body as string);
    expect(payload.billingContact).toBeNull();
  });

  it("still delivers when the billing contact lookup fails", async () => {
    mockPrisma.user.findMany.mockRejectedValue(new Error("db down"));
    const fetchImpl = fakeFetch(response(200));
    vi.stubGlobal("fetch", fetchImpl);

    notifyOrgCreated(ORG);
    await runScheduled();

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(
      JSON.parse(fetchImpl.mock.calls[0][1]?.body as string).billingContact,
    ).toBeNull();
    expect(mockLogger.warn).toHaveBeenCalled();
  });

  it("does nothing without CONTROL_PLANE_WEBHOOK_URL", async () => {
    vi.stubEnv("CONTROL_PLANE_WEBHOOK_URL", "");
    const fetchImpl = fakeFetch(response(200));
    vi.stubGlobal("fetch", fetchImpl);

    notifyOrgCreated(ORG);
    await runScheduled();

    expect(afterMock.scheduled).toHaveLength(0);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(mockPrisma.user.findMany).not.toHaveBeenCalled();
  });

  it("does nothing outside cloud mode, even with a URL", async () => {
    vi.stubEnv("CONTROL_PLANE_SECRET", "");
    const fetchImpl = fakeFetch(response(200));
    vi.stubGlobal("fetch", fetchImpl);

    notifyOrgCreated(ORG);
    await runScheduled();

    expect(afterMock.scheduled).toHaveLength(0);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("runs the delivery detached when after() is unavailable", async () => {
    afterMock.failWith = new Error(
      "`after` was called outside a request scope",
    );
    const fetchImpl = fakeFetch(response(200));
    vi.stubGlobal("fetch", fetchImpl);

    expect(() => notifyOrgCreated(ORG)).not.toThrow();

    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(1));
  });

  it("does not throw and logs when the receiver answers with an error", async () => {
    vi.stubGlobal("fetch", fakeFetch(response(400)));

    expect(() => notifyOrgCreated(ORG)).not.toThrow();
    await runScheduled();

    expect(mockLogger.error).toHaveBeenCalledWith(
      expect.stringContaining("not delivered"),
      expect.objectContaining({ orgId: ORG.id }),
    );
  });

  it("does not throw while the receiver is down", async () => {
    vi.useFakeTimers();
    const fetchImpl = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    vi.stubGlobal("fetch", fetchImpl);

    expect(() => notifyOrgCreated(ORG)).not.toThrow();
    const settled = runScheduled();
    await vi.advanceTimersByTimeAsync(2_000);
    await settled;

    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(mockLogger.error).toHaveBeenCalledWith(
      expect.stringContaining("not delivered"),
      expect.objectContaining({ orgId: ORG.id }),
    );
  });

  it("does not throw for a malformed organization", async () => {
    const broken = { id: ORG.id, name: "x", slug: "x" } as never;
    vi.stubGlobal("fetch", fakeFetch(response(200)));

    expect(() => notifyOrgCreated(broken)).not.toThrow();
    await runScheduled();

    expect(mockLogger.error).toHaveBeenCalledWith(
      expect.stringContaining("failed"),
      expect.objectContaining({ orgId: ORG.id }),
    );
  });
});
