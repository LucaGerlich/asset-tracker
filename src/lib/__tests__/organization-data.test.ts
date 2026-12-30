import { describe, expect, it, vi } from "vitest";
import {
  loadOrganizationScope,
  ORGANIZATION_TABLES,
  PLATFORM_TABLES,
} from "@/lib/organization-data";
import { schemaModels } from "./helpers/prisma-schema";

const SECRET_NAME = /password|secret|token|key|hash|code|credential/i;

/** Columns that only sound like a secret, each with the reason. */
const NOT_SECRET: Record<string, string> = {
  "licence.licencekey": "the licence key the organization bought",
  "AutomationActionMark.actionKey": "which action of a rule ran",
  "AutomationActionMark.dueKey": "which due date it ran for",
  "WebhookDelivery.statusCode": "HTTP status of the answer",
};

const models = new Map(schemaModels().map((model) => [model.name, model]));
const listed = new Map(
  ORGANIZATION_TABLES.map((table) => [table.model, table]),
);
const scope = {
  organizationId: "7b0f3c52-3f5e-4f1a-9a57-2f0f4f3f6a10",
  userIds: ["1c7d0d1e-9a3b-4c55-8d52-0f6f3f0b2a11"],
  emails: ["person@example.test"],
};

describe("the list of an organization's tables", () => {
  it("names every table of the schema exactly once", () => {
    const names = [
      ...ORGANIZATION_TABLES.map((table) => table.model),
      ...Object.keys(PLATFORM_TABLES),
    ];
    expect([...names].sort()).toEqual([...models.keys()].sort());
  });

  it("names the database table and the primary key of each", () => {
    for (const { model, table, id } of ORGANIZATION_TABLES) {
      expect(table, model).toBe(models.get(model)?.table);
      expect(id, model).toBe(models.get(model)?.id);
    }
  });

  it("lists only columns that exist", () => {
    for (const { model, secret, exportAs } of ORGANIZATION_TABLES) {
      for (const column of [
        ...(secret ?? []),
        ...Object.keys(exportAs ?? {}),
      ]) {
        expect(
          models.get(model)?.columns.has(column),
          `${model}.${column}`,
        ).toBe(true);
      }
    }
  });

  it("keeps every column that sounds like a secret out of the export", () => {
    const open = [...listed.values()]
      .filter((table) => table.exported)
      .flatMap(({ model, secret }) =>
        [...(models.get(model)?.columns ?? [])]
          .filter(
            ([column, type]) =>
              // A field typed as another model is a relation, not a column.
              !models.has(type) &&
              SECRET_NAME.test(column) &&
              !secret?.includes(column),
          )
          .map(([column]) => `${model}.${column}`),
      );
    expect(open.sort()).toEqual(Object.keys(NOT_SECRET).sort());
  });

  it("keeps mail bodies and webhook answers out of the export", () => {
    expect(listed.get("notification_queue")?.secret).toEqual([
      "body",
      "lastError",
    ]);
    expect(listed.get("WebhookDelivery")?.secret).toEqual([
      "response",
      "error",
    ]);
  });

  it("hands the organization its own licence keys and webhook addresses", () => {
    expect(listed.get("licence")?.secret).toEqual(["licencekeyHash"]);
    expect(listed.get("Webhook")?.secret).toEqual(["secret"]);
  });

  it("leaves only sign-in records out of the export", () => {
    const left = ORGANIZATION_TABLES.filter((table) => !table.exported);
    expect(left.map((table) => table.model).sort()).toEqual([
      "accounts",
      "sessions",
      "system_settings",
      "twoFactor",
      "verification",
    ]);
  });

  it("never narrows a table to one person", () => {
    for (const { model, rows } of ORGANIZATION_TABLES) {
      expect(JSON.stringify(rows(scope)), model).not.toContain('""');
    }
  });
});

describe("loadOrganizationScope", () => {
  const client = (rows: { userid: string; email: string | null }[]) => {
    const findMany = vi.fn().mockResolvedValue(rows);
    return {
      findMany,
      db: { user: { findMany } } as unknown as Parameters<
        typeof loadOrganizationScope
      >[0],
    };
  };

  it.each(["", undefined])("refuses the id %j", async (id) => {
    const { db, findMany } = client([]);
    await expect(loadOrganizationScope(db, id as string)).rejects.toThrow(
      "organization id",
    );
    expect(findMany).not.toHaveBeenCalled();
  });

  it("collects the members and their addresses in both spellings", async () => {
    const { db, findMany } = client([
      { userid: "one", email: "Ada@Example.test" },
      { userid: "two", email: "bo@example.test" },
      { userid: "three", email: null },
    ]);
    await expect(loadOrganizationScope(db, "org")).resolves.toEqual({
      organizationId: "org",
      userIds: ["one", "two", "three"],
      emails: ["Ada@Example.test", "ada@example.test", "bo@example.test"],
    });
    expect(findMany).toHaveBeenCalledWith({
      where: { organizationId: "org" },
      select: { userid: true, email: true },
    });
  });
});
