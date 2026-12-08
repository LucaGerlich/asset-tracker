import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, vi, afterEach } from "vitest";
import { jwtVerify } from "jose";

vi.mock("@/lib/logger");
vi.mock("@/lib/prisma");
// The sample token needs a fixed jti; everything else in node:crypto stays real.
vi.mock("node:crypto", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:crypto")>()),
  randomUUID: () => "33333333-3333-4333-8333-333333333333",
}));

import { deriveKey } from "@/lib/control-plane/keys";
import { signEvent, type OrgCreatedPayload } from "@/lib/control-plane/events";
import {
  HANDOFF_AUDIENCE,
  HANDOFF_TTL_SECONDS,
  signHandoffToken,
} from "@/lib/control-plane/handoff";

interface Vectors {
  secret: string;
  keys: { "events-v1": string; "handoff-v1": string };
  event: { timestamp: string; rawBody: string; signature: string };
  handoff: {
    issuer: string;
    audience: string;
    issuedAt: number;
    ttlSeconds: number;
    jti: string;
    claims: { userId: string; orgId: string; email: string };
    token: string;
  };
}

// The control plane's own tests read this file, so a change here is a change
// to the contract: regenerate it deliberately, never to make a test pass.
const vectors: Vectors = JSON.parse(
  readFileSync(
    join(process.cwd(), "tests/fixtures/control-plane-vectors.json"),
    "utf8",
  ),
);

function hex(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("hex");
}

describe("control-plane vectors", () => {
  it("derives the committed purpose keys from the committed secret", () => {
    expect(hex(deriveKey("events-v1", vectors.secret))).toBe(
      vectors.keys["events-v1"],
    );
    expect(hex(deriveKey("handoff-v1", vectors.secret))).toBe(
      vectors.keys["handoff-v1"],
    );
  });

  it("signs the committed event body to the committed signature", () => {
    const key = deriveKey("events-v1", vectors.secret);

    expect(signEvent(vectors.event.rawBody, vectors.event.timestamp, key)).toBe(
      vectors.event.signature,
    );
  });

  it("keeps the committed event body in the org.created payload shape", () => {
    const payload: OrgCreatedPayload = JSON.parse(vectors.event.rawBody);

    expect(Object.keys(payload)).toEqual([
      "id",
      "name",
      "slug",
      "createdAt",
      "billingContact",
    ]);
    expect(JSON.stringify(payload)).toBe(vectors.event.rawBody);
  });
});

describe("control-plane vectors: billing handoff", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  async function signSample(): Promise<string> {
    vi.stubEnv("CONTROL_PLANE_SECRET", vectors.secret);
    vi.stubEnv("BETTER_AUTH_URL", `${vectors.handoff.issuer}/`);
    return signHandoffToken(
      vectors.handoff.claims,
      new Date(vectors.handoff.issuedAt * 1000),
    );
  }

  it("signs the committed claims to the committed token", async () => {
    expect(await signSample()).toBe(vectors.handoff.token);
  });

  it("verifies with the committed handoff key, issuer and audience", async () => {
    const { payload } = await jwtVerify(
      vectors.handoff.token,
      deriveKey("handoff-v1", vectors.secret),
      {
        issuer: vectors.handoff.issuer,
        audience: vectors.handoff.audience,
        currentDate: new Date(vectors.handoff.issuedAt * 1000),
      },
    );

    expect(payload).toMatchObject({
      sub: vectors.handoff.claims.userId,
      orgId: vectors.handoff.claims.orgId,
      email: vectors.handoff.claims.email,
      jti: vectors.handoff.jti,
      iat: vectors.handoff.issuedAt,
      exp: vectors.handoff.issuedAt + vectors.handoff.ttlSeconds,
    });
  });

  it("keeps the committed audience and lifetime in line with the code", () => {
    expect(vectors.handoff.audience).toBe(HANDOFF_AUDIENCE);
    expect(vectors.handoff.ttlSeconds).toBe(HANDOFF_TTL_SECONDS);
  });
});
