import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

/**
 * Static guard: the admin settings page lists every system_settings row for a
 * super-admin, and the table also holds the deployment marker. The query has
 * to filter through HIDDEN_SETTING_KEY_PREFIXES, or the marker is shipped to
 * the browser. (The page cannot export its loader: Next.js restricts the
 * exports of a page file.)
 */

const PAGE = path.resolve(__dirname, "../admin/settings/page.tsx");

describe("admin settings page", () => {
  const source = readFileSync(PAGE, "utf8");

  it("filters the system_settings list through HIDDEN_SETTING_KEY_PREFIXES", () => {
    const call = source.slice(
      source.indexOf("prisma.system_settings.findMany("),
    );
    const args = call.slice(0, call.indexOf("orderBy"));

    expect(args).toContain("NOT: HIDDEN_SETTING_KEY_PREFIXES.map");
    expect(args).toContain("startsWith: prefix");
  });

  it("imports the prefix list from settings-keys", () => {
    expect(source).toMatch(
      /import \{[^}]*HIDDEN_SETTING_KEY_PREFIXES[^}]*\} from "@\/lib\/settings-keys"/,
    );
  });
});
