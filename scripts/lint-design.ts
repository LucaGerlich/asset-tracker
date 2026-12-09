/**
 * Design guard (docs/DESIGN.md §9): fails when app code reintroduces patterns
 * the design language rules out.
 *
 *   bun scripts/lint-design.ts
 *
 * It scans src/ for class names only (hex colours in PDF routes, QR codes and
 * brand logos are legitimate and not checked). Vendored components that we
 * do not restyle are skipped.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

interface Rule {
  name: string;
  pattern: RegExp;
}

const PALETTE =
  "red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|slate|gray|zinc|neutral|stone";

export const RULES: readonly Rule[] = [
  {
    name: "palette colour class (use semantic or signal tokens)",
    pattern: new RegExp(
      `(?<![\\w-])(?:bg|text|border|ring|fill|stroke|outline|divide|from|via|to|placeholder|decoration)-(?:${PALETTE})-\\d{2,3}(?![\\w-])`,
    ),
  },
  {
    name: "font weight above 600",
    pattern: /(?<![\w-])font-(?:bold|extrabold|black)(?![\w-])/,
  },
  {
    name: "radius above 12px",
    pattern: /(?<![\w-])rounded-(?:2xl|3xl)(?![\w-])/,
  },
  {
    name: "heavy shadow (use shadow-border/raised/popover/modal)",
    pattern: /(?<![\w-])shadow-(?:lg|xl|2xl)(?![\w-])/,
  },
  {
    name: "transform on hover or press",
    pattern: /(?<![\w-])(?:hover|active):(?:scale-|-?translate-)/,
  },
  {
    name: "ring-based focus (use focus-ring)",
    pattern: /(?<![\w-])focus(?:-visible)?:ring(?:-|(?![\w-]))/,
  },
  { name: "hover-lift utility", pattern: /(?<![\w-])hover-lift(?![\w-])/ },
  {
    // Luca, 2026-12-09: no accent stripe on the side of cards, alerts, rows or
    // nav items, whether drawn with an inset shadow or a thick side border.
    name: "coloured edge stripe on a side (use a neutral ring and a signal dot or icon)",
    pattern:
      /(?<![\w-])(?:shadow-\[inset_-?\d+px_0|border-(?:l|r|s|e|x)-(?:\d|\[))/,
  },
];

/** Files that are vendored or must keep literal styling. */
const SKIP = [/^src\/components\/ui\/map\.jsx$/, /\/__tests__\//];

export interface Violation {
  file: string;
  line: number;
  rule: string;
  text: string;
}

export function findViolations(file: string, source: string): Violation[] {
  const violations: Violation[] = [];
  source.split("\n").forEach((text, index) => {
    for (const rule of RULES) {
      if (rule.pattern.test(text)) {
        violations.push({
          file,
          line: index + 1,
          rule: rule.name,
          text: text.trim(),
        });
      }
    }
  });
  return violations;
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(tsx?|jsx?)$/.test(name) ? [path] : [];
  });
}

function main(): void {
  const root = process.cwd();
  const violations = sourceFiles(join(root, "src"))
    .map((path) => relative(root, path))
    .filter((file) => !SKIP.some((skip) => skip.test(file)))
    .flatMap((file) => findViolations(file, readFileSync(file, "utf8")));

  for (const v of violations) {
    console.error(
      `${v.file}:${v.line}  ${v.rule}\n    ${v.text.slice(0, 160)}`,
    );
  }
  if (violations.length > 0) {
    console.error(
      `\n${violations.length} design violation(s). See docs/DESIGN.md §9.`,
    );
    process.exit(1);
  }
  console.log("Design guard: no violations.");
}

if (import.meta.main) main();
