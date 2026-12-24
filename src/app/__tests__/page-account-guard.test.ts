import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Source text only, like page-access-wiring: a session cookie alone does not say
// that the account may still be used, so every signed-in page asks a guard that
// does and sends the browser to the sign-in page otherwise.

const APP_DIR = path.resolve(__dirname, "..");

const PUBLIC_PAGES = new Set([
  "page.tsx",
  "login/page.tsx",
  "register/page.tsx",
  "setup/page.tsx",
  "forgot-password/page.tsx",
  "reset-password/page.tsx",
  "set-password/[token]/page.tsx",
  "invite/[token]/page.tsx",
  "mfa-verify/page.tsx",
  "offline/page.tsx",
  "suspended/page.tsx",
]);

/** These resolve the organization context themselves and redirect without one. */
const CHECKS_CONTEXT = new Set(["dashboard/page.tsx", "user/page.tsx"]);

const GUARD =
  /\b(?:requireAuth|requireAdmin|requireCanRequest|requirePageAccess)\(/;

function collectPages(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = path.join(dir, entry);
    if (entry === "api" || entry === "__tests__") return [];
    if (statSync(full).isDirectory()) return collectPages(full);
    return entry === "page.tsx" ? [path.relative(APP_DIR, full)] : [];
  });
}

describe("signed-in pages", () => {
  const pages = collectPages(APP_DIR).filter((file) => !PUBLIC_PAGES.has(file));

  it.each(pages)("%s checks the account", (file) => {
    const source = readFileSync(path.join(APP_DIR, file), "utf8");
    expect(source).toMatch(
      CHECKS_CONTEXT.has(file) ? /redirect\("\/login"\)/ : GUARD,
    );
  });
});
