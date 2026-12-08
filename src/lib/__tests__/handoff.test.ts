import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { jwtVerify, decodeProtectedHeader, errors } from "jose";
import {
  HANDOFF_AUDIENCE,
  HANDOFF_TTL_SECONDS,
  renderHandoffPage,
  signHandoffToken,
} from "@/lib/control-plane/handoff";
import { deriveKey } from "@/lib/control-plane/keys";
import {
  TEST_CONTROL_PLANE_SECRET,
  stubCloudMode,
} from "../../../tests/setup/cloud-mode";

const CLAIMS = {
  userId: "11111111-1111-4111-8111-111111111111",
  orgId: "22222222-2222-4222-8222-222222222222",
  email: "admin@example.com",
};
const APP_ORIGIN = "https://app.example.com";
const NOW = new Date("2026-10-12T10:00:00.000Z");

beforeEach(() => {
  stubCloudMode();
  vi.stubEnv("BETTER_AUTH_URL", `${APP_ORIGIN}/`);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

function handoffKey(): Uint8Array {
  return deriveKey("handoff-v1", TEST_CONTROL_PLANE_SECRET);
}

describe("signHandoffToken", () => {
  it("signs an HS256 token with the claims the control plane verifies", async () => {
    const token = await signHandoffToken(CLAIMS, NOW);

    expect(decodeProtectedHeader(token)).toMatchObject({ alg: "HS256" });
    const { payload } = await jwtVerify(token, handoffKey(), {
      issuer: APP_ORIGIN,
      audience: HANDOFF_AUDIENCE,
      currentDate: NOW,
    });
    expect(payload).toMatchObject({
      iss: APP_ORIGIN,
      aud: "billing-handoff",
      sub: CLAIMS.userId,
      orgId: CLAIMS.orgId,
      email: CLAIMS.email,
      iat: NOW.getTime() / 1000,
    });
    expect(payload.jti).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("expires 60 seconds after it was issued", async () => {
    const token = await signHandoffToken(CLAIMS, NOW);

    const { payload } = await jwtVerify(token, handoffKey(), {
      currentDate: NOW,
    });
    expect(HANDOFF_TTL_SECONDS).toBe(60);
    expect(payload.exp).toBe(NOW.getTime() / 1000 + 60);

    await expect(
      jwtVerify(token, handoffKey(), {
        currentDate: new Date(NOW.getTime() + 59_000),
      }),
    ).resolves.toBeDefined();
    await expect(
      jwtVerify(token, handoffKey(), {
        currentDate: new Date(NOW.getTime() + 61_000),
      }),
    ).rejects.toBeInstanceOf(errors.JWTExpired);
  });

  it("uses a fresh jti for every token", async () => {
    const first = await jwtVerify(
      await signHandoffToken(CLAIMS, NOW),
      handoffKey(),
      { currentDate: NOW },
    );
    const second = await jwtVerify(
      await signHandoffToken(CLAIMS, NOW),
      handoffKey(),
      { currentDate: NOW },
    );

    expect(first.payload.jti).not.toBe(second.payload.jti);
  });

  it("uses the app origin without a trailing slash as the issuer", async () => {
    const token = await signHandoffToken(CLAIMS, NOW);
    const { payload } = await jwtVerify(token, handoffKey(), {
      currentDate: NOW,
    });

    expect(payload.iss).toBe("https://app.example.com");
  });

  it("is not verifiable with the events key or another secret", async () => {
    const token = await signHandoffToken(CLAIMS, NOW);

    await expect(
      jwtVerify(token, deriveKey("events-v1", TEST_CONTROL_PLANE_SECRET), {
        currentDate: NOW,
      }),
    ).rejects.toBeInstanceOf(errors.JWSSignatureVerificationFailed);
    await expect(
      jwtVerify(token, deriveKey("handoff-v1", "x".repeat(48)), {
        currentDate: NOW,
      }),
    ).rejects.toBeInstanceOf(errors.JWSSignatureVerificationFailed);
  });

  it("does not carry the control plane secret", async () => {
    const token = await signHandoffToken(CLAIMS, NOW);

    expect(token).not.toContain(TEST_CONTROL_PLANE_SECRET);
    expect(
      Buffer.from(token.split(".")[1], "base64url").toString(),
    ).not.toContain(TEST_CONTROL_PLANE_SECRET);
  });

  it("throws when there is no control plane secret", async () => {
    vi.stubEnv("CONTROL_PLANE_SECRET", "");

    await expect(signHandoffToken(CLAIMS, NOW)).rejects.toThrow();
  });
});

describe("renderHandoffPage", () => {
  const ACTION = "https://billing.example.com/handoff";

  it("posts the token in a form body and submits it with a nonce'd script", () => {
    const html = renderHandoffPage({
      action: ACTION,
      token: "header.payload.signature",
      nonce: "bm9uY2U=",
    });

    expect(html).toContain(
      `<form id="handoff" method="post" action="${ACTION}">`,
    );
    expect(html).toContain(
      '<input type="hidden" name="token" value="header.payload.signature">',
    );
    expect(html).toContain('<button type="submit">');
    expect(html).toContain(
      '<script nonce="bm9uY2U=">document.getElementById("handoff").submit();</script>',
    );
    expect(html).toContain('<meta name="referrer" content="strict-origin">');
  });

  it("keeps the token out of the action URL", () => {
    const html = renderHandoffPage({
      action: ACTION,
      token: "header.payload.signature",
      nonce: null,
    });

    expect(html).not.toMatch(/action="[^"]*header\.payload\.signature/);
  });

  it("renders no script without a nonce, so the button is the way on", () => {
    const html = renderHandoffPage({ action: ACTION, token: "t", nonce: null });

    expect(html).not.toContain("<script");
    expect(html).toContain('<button type="submit">');
  });

  it("escapes hostile values in every position", () => {
    const hostile = `"><script>alert(1)</script>`;
    const html = renderHandoffPage({
      action: hostile,
      token: hostile,
      nonce: hostile,
    });

    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).not.toContain(`"><script`);
    expect(html).toContain("&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;");
  });
});
