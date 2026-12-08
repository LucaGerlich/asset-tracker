import { describe, it, expect } from "vitest";
import pg from "pg";
import {
  readDeploymentMode,
  writeDeploymentMode,
} from "../../scripts/lib/deployment-mode-marker";

// Same opt-in as backfill-entitlements.db.test.ts: never trust the host of
// DATABASE_URL; CI sets ALLOW_DESTRUCTIVE_DB_TESTS=1 for its throwaway
// Postgres. Everything runs in a transaction that is rolled back.
const databaseUrl = process.env.DATABASE_URL;
const describeDb =
  databaseUrl && process.env.ALLOW_DESTRUCTIVE_DB_TESTS === "1"
    ? describe
    : describe.skip;
const DB_TEST = { timeout: 30_000 };
const SCHEMA = process.env.DB_SCHEMA || "assettool";
const SETTINGS = `"${SCHEMA}"."system_settings"`;

async function inRolledBackTransaction(
  fn: (client: pg.Client) => Promise<void>,
): Promise<void> {
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    await client.query("BEGIN");
    // Hermetic: whatever the database holds, start without a marker.
    await client.query(
      `DELETE FROM ${SETTINGS} WHERE "settingKey" = 'deployment.mode'`,
    );
    await fn(client);
  } finally {
    await client.query("ROLLBACK");
    await client.end();
  }
}

interface MarkerRow {
  id: string;
  settingValue: string;
  settingType: string;
  category: string;
  isEncrypted: boolean;
  createdAt: Date;
  updatedAt: Date;
}

async function markerRows(client: pg.Client): Promise<MarkerRow[]> {
  const result = await client.query<MarkerRow>(
    `SELECT "id", "settingValue", "settingType", "category", "isEncrypted",
            "createdAt", "updatedAt"
       FROM ${SETTINGS} WHERE "settingKey" = 'deployment.mode'`,
  );
  return result.rows;
}

describeDb("set-deployment-mode against Postgres", () => {
  it("reports no marker before the first write", DB_TEST, async () => {
    await inRolledBackTransaction(async (client) => {
      await expect(readDeploymentMode(client, SCHEMA)).resolves.toBeNull();
    });
  });

  it("writes the marker and reads it back", DB_TEST, async () => {
    await inRolledBackTransaction(async (client) => {
      await writeDeploymentMode(client, SCHEMA, "cloud");

      await expect(readDeploymentMode(client, SCHEMA)).resolves.toBe("cloud");
      const rows = await markerRows(client);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        settingValue: "cloud",
        settingType: "string",
        category: "deployment",
        isEncrypted: false,
      });
      expect(rows[0].updatedAt).toBeInstanceOf(Date);
    });
  });

  it(
    "is idempotent: a second write keeps one row and its identity",
    DB_TEST,
    async () => {
      await inRolledBackTransaction(async (client) => {
        await writeDeploymentMode(client, SCHEMA, "cloud");
        const [first] = await markerRows(client);

        await writeDeploymentMode(client, SCHEMA, "cloud");
        const rows = await markerRows(client);

        expect(rows).toHaveLength(1);
        expect(rows[0].id).toBe(first.id);
        expect(rows[0].createdAt).toEqual(first.createdAt);
        expect(rows[0].settingValue).toBe("cloud");
      });
    },
  );

  it(
    "overwrites a stale value and leaves other settings alone",
    DB_TEST,
    async () => {
      await inRolledBackTransaction(async (client) => {
        await client.query(
          `INSERT INTO ${SETTINGS}
             ("settingKey", "settingValue", "settingType", "category", "updatedAt")
           VALUES ('deployment.mode', 'stale', 'string', 'deployment', now()),
                  ('marker-test.other', 'keep', 'string', 'test', now())`,
        );

        await writeDeploymentMode(client, SCHEMA, "cloud");

        await expect(readDeploymentMode(client, SCHEMA)).resolves.toBe("cloud");
        const other = await client.query(
          `SELECT "settingValue" FROM ${SETTINGS} WHERE "settingKey" = 'marker-test.other'`,
        );
        expect(other.rows).toEqual([{ settingValue: "keep" }]);
      });
    },
  );
});
