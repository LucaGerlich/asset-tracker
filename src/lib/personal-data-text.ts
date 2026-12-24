/** Finds and removes a person's name and address in free text and JSON. */
import { escapeHtml } from "@/lib/html-escape";

export const REDACTED_NAME = "[Deleted] User";
export const REDACTED_ADDRESS = "[removed]";

export interface Person {
  email: string | null;
  firstname: string;
  lastname: string;
}

export interface PersonMatcher {
  /** Spellings to search the database for, case-insensitively. */
  addresses: string[];
  names: string[];
  mentions: (value: unknown) => boolean;
  redact: (value: unknown) => unknown;
}

const escapeRegExp = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The spellings a value takes in mail bodies and in JSON kept as text. */
const spellings = (value: string) => [
  ...new Set([value, escapeHtml(value), JSON.stringify(value).slice(1, -1)]),
];

/**
 * With `includeName` off only the address is matched, for rows where a name
 * could as well be somebody else's.
 */
export function personMatcher(
  person: Person,
  { includeName = true }: { includeName?: boolean } = {},
): PersonMatcher {
  const first = person.firstname.trim();
  const last = person.lastname.trim();
  const addresses = person.email ? spellings(person.email) : [];
  const names =
    includeName && first && last
      ? [`${first} ${last}`, `${last}, ${first}`].flatMap(spellings)
      : [];

  // Whole words only. A letter after a backslash is an escaped line break in
  // JSON, not the start of a longer word.
  const patterns: [RegExp, string][] = [
    ...addresses.map((address): [RegExp, string] => [
      new RegExp(
        `(?<!(?<!\\\\)[\\p{L}\\p{N}._%+-])${escapeRegExp(address)}(?![\\p{L}\\p{N}_-]|\\.[\\p{L}\\p{N}])`,
        "giu",
      ),
      REDACTED_ADDRESS,
    ]),
    ...names.map((name): [RegExp, string] => [
      new RegExp(
        `(?<!(?<!\\\\)[\\p{L}\\p{N}])${escapeRegExp(name)}(?![\\p{L}\\p{N}])`,
        "giu",
      ),
      REDACTED_NAME,
    ]),
  ];

  const redactText = (text: string) =>
    patterns.reduce(
      (result, [pattern, replacement]) => result.replace(pattern, replacement),
      text,
    );

  const redact = (value: unknown): unknown => {
    if (typeof value === "string") return redactText(value);
    if (Array.isArray(value)) return value.map(redact);
    if (value && Object.getPrototypeOf(value) === Object.prototype) {
      return Object.fromEntries(
        Object.entries(value).map(([key, entry]) => [key, redact(entry)]),
      );
    }
    return value;
  };

  return {
    addresses,
    names,
    redact,
    mentions: (value) =>
      JSON.stringify(redact(value)) !== JSON.stringify(value),
  };
}
