/** Finds and removes a person's name and address in free text and JSON. */
import { escapeHtml } from "@/lib/html-escape";

export const REDACTED_NAME = "[Deleted] User";
export const REDACTED_ADDRESS = "[removed]";

export interface Person {
  email: string | null;
  firstname: string;
  lastname: string;
  username?: string | null;
}

export interface PersonMatcher {
  /** Spellings to search the database for, case-insensitively. */
  needles: string[];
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
 * A name that goes on after a hyphen belongs to somebody else. With
 * `includeName` off the name is left alone, for rows where it could as
 * well be somebody else's. With `includeUsername` on the exact username counts
 * too, for text that names people that way.
 */
export function personMatcher(
  person: Person,
  {
    includeName = true,
    includeUsername = false,
  }: { includeName?: boolean; includeUsername?: boolean } = {},
): PersonMatcher {
  const first = person.firstname.trim();
  const last = person.lastname.trim();
  const addresses = person.email ? spellings(person.email) : [];
  const names =
    includeName && first && last
      ? [`${first} ${last}`, `${last}, ${first}`].flatMap(spellings)
      : [];
  const username = includeUsername ? person.username?.trim() : undefined;

  // Whole words only. A letter after a backslash is an escaped line break in
  // JSON, not the start of a longer word. Names also end at no hyphen that
  // joins them to a further part.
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
        `(?<!(?<!\\\\)[\\p{L}\\p{N}]-?)${escapeRegExp(name)}(?!-?[\\p{L}\\p{N}])`,
        "giu",
      ),
      REDACTED_NAME,
    ]),
    ...(username
      ? [
          [
            new RegExp(
              `(?<![\\p{L}\\p{N}._@-])${escapeRegExp(username)}(?![\\p{L}\\p{N}_@-]|\\.[\\p{L}\\p{N}])`,
              "gu",
            ),
            REDACTED_ADDRESS,
          ] as [RegExp, string],
        ]
      : []),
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
    needles: [...addresses, ...names, ...(username ? [username] : [])],
    redact,
    mentions: (value) =>
      JSON.stringify(redact(value)) !== JSON.stringify(value),
  };
}
