import { describe, it, expect } from "vitest";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

/**
 * Every page that waits for server data must have a `loading.tsx` next to it,
 * so navigation shows the shape of the page instead of a blank screen. A new
 * async page without one fails here.
 */

const APP_DIR = path.resolve(__dirname, "..");

/**
 * Async pages that never render a waiting state: they only redirect, or show
 * a static notice. Paths are relative to `src/app`.
 */
const NO_LOADING_NEEDED = new Set([
  "page.tsx", // redirects to the dashboard or the sign-in page
  "suspended/page.tsx", // static notice, no list or form
  "invite/[token]/page.tsx", // resolves a token and renders a short card
  "login/page.tsx", // redirects a signed-in user, otherwise the form
]);

function collectPages(dir: string): string[] {
  const pages: string[] = [];
  for (const entry of readdirSync(dir)) {
    if (entry === "api" || entry === "__tests__") continue;
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) {
      pages.push(...collectPages(full));
    } else if (entry === "page.tsx") {
      pages.push(path.relative(APP_DIR, full));
    }
  }
  return pages;
}

function isAsyncPage(file: string): boolean {
  const source = readFileSync(path.join(APP_DIR, file), "utf8");
  return /export default async function/.test(source);
}

describe("route loading states", () => {
  const dataPages = collectPages(APP_DIR)
    .filter(isAsyncPage)
    .filter((file) => !NO_LOADING_NEEDED.has(file));

  it("finds the data pages", () => {
    expect(dataPages.length).toBeGreaterThan(50);
  });

  it("gives every data page a loading.tsx in its own segment", () => {
    const missing = dataPages.filter(
      (file) =>
        !existsSync(path.join(APP_DIR, path.dirname(file), "loading.tsx")),
    );
    expect(missing).toEqual([]);
  });

  it("keeps the allow-list free of stale entries", () => {
    for (const file of NO_LOADING_NEEDED) {
      expect(existsSync(path.join(APP_DIR, file))).toBe(true);
    }
  });
});
