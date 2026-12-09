import { describe, expect, it } from "vitest";

import { findViolations } from "../../scripts/lint-design";

const rulesHit = (line: string) =>
  findViolations("x.tsx", line).map((v) => v.rule);

describe("lint-design", () => {
  it.each([
    ['className="bg-green-100 text-green-800"', "palette colour class"],
    ['className="dark:text-red-400"', "palette colour class"],
    ['className="font-bold"', "font weight above 600"],
    ['className="rounded-2xl"', "radius above 12px"],
    ['className="shadow-lg"', "heavy shadow"],
    ['className="hover:scale-105"', "transform on hover or press"],
    ['className="active:scale-[0.98]"', "transform on hover or press"],
    ['className="focus-visible:ring-2"', "ring-based focus"],
    ['className="focus:ring"', "ring-based focus"],
    ['className="hover-lift"', "hover-lift utility"],
    [
      'className="shadow-[inset_2px_0_0_var(--selection)]"',
      "coloured edge stripe",
    ],
    [
      'className="shadow-[inset_3px_0_0_var(--signal-red),0_0_0_1px_var(--border)]"',
      "coloured edge stripe",
    ],
    ['className="border-l-4 border-l-primary"', "coloured edge stripe"],
    ['className="border-s-2"', "coloured edge stripe"],
  ])("flags %s", (line, rule) => {
    expect(rulesHit(line).some((r) => r.startsWith(rule))).toBe(true);
  });

  it.each([
    'className="bg-secondary text-secondary-foreground dot-green"',
    'className="text-signal-red bg-signal-amber/60"',
    'className="font-semibold rounded-xl shadow-raised shadow-popover"',
    'className="focus-ring focus-ring-inset"',
    'className="-translate-y-1/2 data-[state=checked]:translate-x-4"',
    'className="border-b-2 border-transparent data-[state=active]:border-selection"',
    'className="border-l border-border"',
    'const color = "#ffffff"; // QR code background',
  ])("allows %s", (line) => {
    expect(rulesHit(line)).toEqual([]);
  });
});
