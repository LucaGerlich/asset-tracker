import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/logger");
vi.mock("@/lib/prisma");

import { deriveKey } from "@/lib/control-plane/keys";
import { signEvent, type OrgCreatedPayload } from "@/lib/control-plane/events";

interface Vectors {
  secret: string;
  keys: { "events-v1": string; "handoff-v1": string };
  event: { timestamp: string; rawBody: string; signature: string };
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
