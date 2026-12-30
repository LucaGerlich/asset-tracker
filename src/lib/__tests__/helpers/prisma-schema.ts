import { readFileSync } from "node:fs";
import { join } from "node:path";

export interface Model {
  name: string;
  /** Table name in the database. */
  table: string;
  columns: Map<string, string>;
  /** Columns that are foreign keys to the user table. */
  userKeys: string[];
  /** A primary key is no reference, whatever the table is called. */
  id?: string;
}

/** The models of prisma/schema.prisma, read from the file itself. */
export function schemaModels(): Model[] {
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
