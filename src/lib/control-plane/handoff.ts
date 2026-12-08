import { randomUUID } from "node:crypto";
import { SignJWT } from "jose";
import { getAppOrigin } from "@/lib/app-origin";
import { deriveKey } from "@/lib/control-plane/keys";
import { escapeHtml } from "@/lib/html-escape";

/** The audience the control plane must require when it verifies a token. */
export const HANDOFF_AUDIENCE = "billing-handoff";

/** A handoff token is good for one minute. */
export const HANDOFF_TTL_SECONDS = 60;

export interface HandoffClaims {
  userId: string;
  orgId: string;
  email: string;
}

/**
 * A short-lived HS256 token that proves to the control plane which admin of
 * which organization asked for billing. The key is derived from
 * CONTROL_PLANE_SECRET for this purpose only; the secret itself never leaves
 * the core. The control plane rejects a reused `jti`.
 */
export async function signHandoffToken(
  claims: HandoffClaims,
  now: Date = new Date(),
): Promise<string> {
  const issuedAt = Math.floor(now.getTime() / 1000);
  return new SignJWT({ orgId: claims.orgId, email: claims.email })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setIssuer(getAppOrigin())
    .setAudience(HANDOFF_AUDIENCE)
    .setSubject(claims.userId)
    .setJti(randomUUID())
    .setIssuedAt(issuedAt)
    .setExpirationTime(issuedAt + HANDOFF_TTL_SECONDS)
    .sign(deriveKey("handoff-v1"));
}

export interface HandoffPageInput {
  /** Where the form posts to: the control plane's handoff endpoint. */
  action: string;
  token: string;
  /** The CSP nonce of this response; without one the visible button is the only way on. */
  nonce: string | null;
}

/**
 * The page that carries the token to the control plane in a POST body, so the
 * token is never part of a URL, a Location header or a Referer. The script
 * submits the form straight away; the button covers a blocked script.
 */
export function renderHandoffPage({
  action,
  token,
  nonce,
}: HandoffPageInput): string {
  const script =
    nonce === null
      ? ""
      : `<script nonce="${escapeHtml(nonce)}">document.getElementById("handoff").submit();</script>`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="strict-origin">
<meta name="robots" content="noindex">
<title>Opening billing</title>
</head>
<body>
<p>Opening billing...</p>
<form id="handoff" method="post" action="${escapeHtml(action)}">
<input type="hidden" name="token" value="${escapeHtml(token)}">
<button type="submit">Continue to billing</button>
</form>
${script}
</body>
</html>
`;
}
