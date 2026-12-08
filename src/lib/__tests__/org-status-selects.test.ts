import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const SRC_DIR = path.resolve(__dirname, "../..");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (name === "__tests__" || name === "__mocks__") return [];
    if (statSync(full).isDirectory()) return sourceFiles(full);
    if (name.endsWith(".test.ts")) return [];
    return /\.tsx?$/.test(name) ? [full] : [];
  });
}

describe("organization status selects", () => {
  it("select lockedAt wherever they select suspendedAt, or the control-plane lock silently stops applying", () => {
    const offenders = sourceFiles(SRC_DIR)
      .filter((file) => {
        const source = readFileSync(file, "utf8");
        return (
          source.includes("suspendedAt: true") &&
          !source.includes("lockedAt: true")
        );
      })
      .map((file) => path.relative(SRC_DIR, file));

    expect(offenders).toEqual([]);
  });
});
