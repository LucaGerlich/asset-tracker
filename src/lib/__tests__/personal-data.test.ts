import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  PERSONAL_TABLES,
  TABLES_WITHOUT_PERSONAL_DATA,
} from "@/lib/personal-data";
import { personMatcher } from "@/lib/personal-data-text";

/** Columns that by their name hold a person, an address or a device. */
const PERSON_COLUMN =
  /user(?!name$)|username|e-?mail|recipient|assignedTo|approver|requester|inviter|licensedto|By$|To$|ipAddress|signature/i;

interface Model {
  name: string;
  /** Table name in the database. */
  table: string;
  columns: Map<string, string>;
  /** Columns that are foreign keys to the user table. */
  userKeys: string[];
  /** A primary key is no reference, whatever the table is called. */
  id?: string;
}

function schemaModels(): Model[] {
  const schema = readFileSync(
    join(process.cwd(), "prisma/schema.prisma"),
    "utf8",
  );
  return [...schema.matchAll(/^model (\w+) \{$([\s\S]*?)^\}$/gm)].map(
    ([, name, body]) => {
      const columns = new Map<string, string>();
      const userKeys: string[] = [];
      let id: string | undefined;
      for (const line of body.split("\n")) {
        const field = line.match(/^\s+(\w+)\s+(\w+)(\[\])?/);
        if (!field) continue;
        const [, column, type] = field;
        const relation = line.match(/@relation\(.*fields: \[(\w+)\]/);
        if (type === "user" && relation) userKeys.push(relation[1]);
        columns.set(column, type);
        if (line.includes("@id")) id = column;
      }
      const table = body.match(/@@map\("(\w+)"\)/)?.[1] ?? name;
      return { name, table, columns, userKeys, id };
    },
  );
}

const listed = new Map(PERSONAL_TABLES.map((table) => [table.model, table]));

describe("the list of personal data", () => {
  it("names every table of the schema exactly once", () => {
    const names = [
      ...PERSONAL_TABLES.map((table) => table.model),
      ...Object.keys(TABLES_WITHOUT_PERSONAL_DATA),
    ];
    expect([...names].sort()).toEqual(
      schemaModels()
        .map((model) => model.name)
        .sort(),
    );
  });

  it("names every column that refers to a person", () => {
    const missing = schemaModels().flatMap(
      ({ name, columns, userKeys, id }) => {
        const table = listed.get(name);
        const covered = new Set([
          ...(table?.refs ?? []),
          ...(table?.emails ?? []),
          ...(table?.text ?? []),
          ...(table?.personal ?? []),
          ...(table?.secret ?? []),
        ]);
        const personal = [...columns]
          .filter(
            ([column, type]) =>
              column !== id && type === "String" && PERSON_COLUMN.test(column),
          )
          .map(([column]) => column);
        return [...new Set([...userKeys, ...personal])]
          .filter((column) => !covered.has(column))
          .map((column) => `${name}.${column}`);
      },
    );
    expect(missing).toEqual([]);
  });

  it("names the database table of every table with JSON columns", () => {
    const models = new Map(schemaModels().map((model) => [model.name, model]));
    for (const table of PERSONAL_TABLES.filter((t) => t.json)) {
      expect(table.dbName, table.model).toBe(models.get(table.model)?.table);
    }
  });

  it("keeps mail bodies and webhook answers out of exports", () => {
    expect(listed.get("notification_queue")?.secret).toEqual([
      "body",
      "lastError",
    ]);
    expect(listed.get("WebhookDelivery")?.secret).toEqual([
      "response",
      "error",
    ]);
  });

  it("lists only columns that exist", () => {
    const models = new Map(schemaModels().map((model) => [model.name, model]));
    for (const table of PERSONAL_TABLES) {
      const columns = models.get(table.model)?.columns;
      for (const column of [
        table.id ?? "id",
        ...(table.refs ?? []),
        ...(table.emails ?? []),
        ...(table.text ?? []),
        ...(table.personal ?? []),
        ...(table.secret ?? []),
      ]) {
        expect(columns?.has(column), `${table.model}.${column}`).toBe(true);
      }
      for (const column of table.json ?? []) {
        expect(table.text).toContain(column);
        expect(columns?.get(column)).toBe("Json");
      }
      for (const column of table.text ?? []) {
        if (columns?.get(column) === "Json") {
          expect(table.json).toContain(column);
        }
      }
    }
  });
});

describe("personMatcher", () => {
  const tina = {
    email: "tina@example.com",
    firstname: "Tina",
    lastname: "O'Hara",
  };
  const { redact, mentions } = personMatcher(tina);

  it("replaces the name and address in any spelling", () => {
    expect(redact("Tina O'Hara <TINA@example.com> asked")).toBe(
      "[Deleted] User <[removed]> asked",
    );
    expect(redact("<b>Tina O&#39;Hara</b>")).toBe("<b>[Deleted] User</b>");
    expect(redact("O'Hara, Tina")).toBe("[Deleted] User");
    expect(redact({ list: ["by Tina O'Hara"], count: 1 })).toEqual({
      list: ["by [Deleted] User"],
      count: 1,
    });
    expect(redact('{"note":"x\\nTina O\'Hara"}')).toBe(
      '{"note":"x\\n[Deleted] User"}',
    );
  });

  it("leaves longer words and other addresses alone", () => {
    expect(mentions("Martina O'Hara")).toBe(false);
    expect(mentions("martina@example.com")).toBe(false);
    expect(mentions("tina@example.com.au")).toBe(false);
    expect(mentions("write to tina@example.com.")).toBe(true);
  });

  it("matches the exact username as a whole word when asked to", () => {
    const withName = personMatcher(
      { ...tina, username: "tohara" },
      { includeName: false, includeUsername: true },
    );
    expect(withName.redact("User tohara: kept (uid=tohara,dc=x).")).toBe(
      "User [removed]: kept (uid=[removed],dc=x).",
    );
    expect(withName.mentions("User tohara2: kept")).toBe(false);
    expect(withName.mentions("User x.tohara: kept")).toBe(false);
    expect(withName.mentions("User TOhara: kept")).toBe(false);
    expect(personMatcher(tina).mentions("User tohara: kept")).toBe(false);
  });

  it("leaves a name alone that goes on after a hyphen", () => {
    const anna = personMatcher({
      firstname: "Anna",
      lastname: "Klein",
      email: null,
    });
    expect(anna.mentions("I am Anna Klein-Vogel")).toBe(false);
    expect(anna.mentions("Klein, Anna-Marie")).toBe(false);
    expect(anna.mentions("Eva-Anna Klein")).toBe(false);
    expect(anna.redact("- Anna Klein - laptop")).toBe(
      "- [Deleted] User - laptop",
    );
  });

  it("matches the address only when asked to", () => {
    const addressOnly = personMatcher(tina, { includeName: false });
    expect(addressOnly.mentions("Tina O'Hara")).toBe(false);
  });
});
