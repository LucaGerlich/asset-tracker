import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// No test in this repo renders a page.tsx, so the wiring is asserted on the
// source text: the guard must run before the first data load.
const pages = [
  {
    file: "src/app/user/[id]/page.tsx",
    guard: 'requirePageAccess({ permission: "user:view", selfId: params.id })',
    loader: "getUserById(",
  },
  {
    file: "src/app/user/[id]/edit/page.tsx",
    guard: "requirePageAccess({ selfId: params.id })",
    loader: "getUserById(",
  },
  {
    file: "src/app/audits/[id]/page.tsx",
    guard: 'requirePageAccess({ permission: "audit_campaign:view" })',
    loader: "getAuditCampaignById(",
  },
  {
    file: "src/app/audits/[id]/scan/page.tsx",
    guard: 'requirePageAccess({ permission: "audit_campaign:scan" })',
    loader: "getAuditCampaignById(",
  },
];

function readPageBody(file: string): string {
  const source = readFileSync(join(process.cwd(), file), "utf8");
  const start = source.indexOf("export default");
  expect(start).toBeGreaterThan(-1);
  return source.slice(start);
}

describe("page permission wiring", () => {
  for (const { file, guard, loader } of pages) {
    it(`${file} guards before loading data`, () => {
      const body = readPageBody(file);
      const guardIndex = body.indexOf(guard);
      const loaderIndex = body.indexOf(loader);
      expect(guardIndex).toBeGreaterThan(-1);
      expect(loaderIndex).toBeGreaterThan(-1);
      expect(guardIndex).toBeLessThan(loaderIndex);
    });
  }

  it("scan page has no generateMetadata that loads the campaign unchecked", () => {
    const source = readFileSync(
      join(process.cwd(), "src/app/audits/[id]/scan/page.tsx"),
      "utf8",
    );
    expect(source).not.toContain("generateMetadata");
  });
});
