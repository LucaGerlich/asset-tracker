import { describe, it, expect, vi } from "vitest";
import type pg from "pg";
import {
  assertConfirmed,
  readDeploymentMode,
  writeDeploymentMode,
} from "../../scripts/lib/deployment-mode-marker";

const TARGET = "db.example.com:5432/postgres/public";

/** A pg client that records the statements it receives. */
function fakeClient(rows: unknown[] = []) {
  const query = vi.fn().mockResolvedValue({ rows, rowCount: rows.length });
  return { client: { query } as unknown as pg.ClientBase, query };
}

describe("assertConfirmed", () => {
  it("accepts the exact target", () => {
    expect(() => assertConfirmed(TARGET, TARGET)).not.toThrow();
  });

  it("requires --confirm and shows the value to repeat", () => {
    expect(() => assertConfirmed(TARGET, undefined)).toThrow(
      `--confirm "${TARGET}" is required`,
    );
  });

  it.each([
    "db.example.com:5432/postgres/assettool",
    "other.example.com:5432/postgres/public",
    `${TARGET} `,
    "",
  ])("rejects the different target %j", (confirm) => {
    expect(() => assertConfirmed(TARGET, confirm)).toThrow(
      `--confirm "${TARGET}" is required`,
    );
  });
});

describe("readDeploymentMode", () => {
  it("reads the marker row from the given schema", async () => {
    const { client, query } = fakeClient([{ settingValue: "cloud" }]);

    await expect(readDeploymentMode(client, "assettool")).resolves.toBe(
      "cloud",
    );

    const [sql, params] = query.mock.calls[0];
    expect(sql).toContain('FROM "assettool"."system_settings"');
    expect(sql).toContain('"settingKey" = $1');
    expect(params).toEqual(["deployment.mode"]);
  });

  it("returns null when there is no row or no value", async () => {
    await expect(
      readDeploymentMode(fakeClient([]).client, "public"),
    ).resolves.toBeNull();
    await expect(
      readDeploymentMode(fakeClient([{ settingValue: null }]).client, "public"),
    ).resolves.toBeNull();
  });

  it("rejects an invalid schema name before querying", async () => {
    const { client, query } = fakeClient();

    await expect(readDeploymentMode(client, 'a"b')).rejects.toThrow();
    expect(query).not.toHaveBeenCalled();
  });
});

describe("writeDeploymentMode", () => {
  it("upserts the marker with parameters, never string-built values", async () => {
    const { client, query } = fakeClient();

    await writeDeploymentMode(client, "public", "cloud");

    expect(query).toHaveBeenCalledTimes(1);
    const [sql, params] = query.mock.calls[0];
    expect(sql).toContain('INSERT INTO "public"."system_settings"');
    expect(sql).toContain('ON CONFLICT ("settingKey") DO UPDATE');
    expect(sql).toContain("'string'");
    expect(sql).toContain("'deployment'");
    expect(sql).not.toContain("cloud");
    expect(params).toEqual(["deployment.mode", "cloud"]);
  });

  it("only touches the value and updatedAt of an existing row", async () => {
    const { client, query } = fakeClient();

    await writeDeploymentMode(client, "public", "cloud");

    const [sql] = query.mock.calls[0];
    const update = String(sql).slice(String(sql).indexOf("DO UPDATE"));
    expect(update).toContain('"settingValue" = EXCLUDED."settingValue"');
    expect(update).toContain('"updatedAt"');
    expect(update).not.toContain('"createdAt"');
    expect(update).not.toContain('"isEncrypted"');
  });

  it("rejects an invalid schema name before querying", async () => {
    const { client, query } = fakeClient();

    await expect(
      writeDeploymentMode(client, "Public", "cloud"),
    ).rejects.toThrow();
    expect(query).not.toHaveBeenCalled();
  });
});
