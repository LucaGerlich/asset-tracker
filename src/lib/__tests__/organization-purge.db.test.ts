import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  afterEach,
  vi,
} from "vitest";
import {
  createScratchDatabase,
  type ScratchDatabase,
} from "./helpers/scratch-database";
import type { Tenant } from "./helpers/purge-fixtures";

// Integration test: purges organizations from Postgres and the local storage.
// Same gate as raw-sql-schema.db.test.ts: only with an explicit
// ALLOW_DESTRUCTIVE_DB_TESTS=1, never decided by the DATABASE_URL host. It
// works in a database of its own, which it creates and drops.
const serverUrl = process.env.DATABASE_URL;
const describeDb =
  serverUrl && process.env.ALLOW_DESTRUCTIVE_DB_TESTS === "1"
    ? describe
    : describe.skip;

const DB_TEST = { timeout: 90_000 };
const PAUSE = 7_340_211;
const SECRET = "test-control-plane-secret-0123456789abcdef";

/** Everything that reads the database URL or the folder when it is loaded. */
async function load() {
  const [prisma, fixtures, purge, preview, record, storage, data, status] =
    await Promise.all([
      import("@/lib/prisma"),
      import("./helpers/purge-fixtures"),
      import("@/lib/organization-purge/purge"),
      import("@/lib/organization-purge/preview"),
      import("@/lib/organization-purge/record"),
      import("@/lib/storage"),
      import("@/lib/organization-data"),
      import("@/app/api/internal/orgs/[id]/status/route"),
    ]);
  return {
    db: prisma.default,
    fixtures,
    purge: purge.purgeOrganization,
    preview: preview.previewPurge,
    assertNoPurge: record.assertNoPurge,
    storage: await storage.getStorage(),
    tables: data.ORGANIZATION_TABLES,
    setStatus: status.POST,
  };
}

describeDb("the purge of an organization", () => {
  let database: ScratchDatabase;
  let client: pg.Client;
  let folder: string;
  let uploads: string;
  let lib: Awaited<ReturnType<typeof load>>;
  let schema: string;
  let pool: pg.Pool;
  const repository = process.cwd();

  beforeAll(async () => {
    database = await createScratchDatabase(serverUrl!);
    folder = await mkdtemp(join(tmpdir(), "purge-"));
    vi.stubEnv("DATABASE_URL", database.url);
    vi.stubEnv("STORAGE_PROVIDER", "local");
    process.chdir(folder);
    uploads = join(process.cwd(), "uploads/attachments");
    const connect = vi.spyOn(pg.Pool.prototype, "connect");
    lib = await load();
    // Nothing below may run against any other database.
    const [{ name }] = await lib.db.$queryRawUnsafe<{ name: string }[]>(
      "SELECT current_database()::text AS name",
    );
    if (name !== database.name) throw new Error(`Connected to ${name}`);
    // The client's pool, to be closed before its database is dropped.
    pool = connect.mock.contexts[0] as pg.Pool;
    connect.mockRestore();
    client = new pg.Client({ connectionString: database.url });
    await client.connect();
    schema = process.env.DB_SCHEMA || "assettool";
    // The lockout table is made by the app at run time, not by a migration.
    await client.query(
      `CREATE TABLE IF NOT EXISTS "${schema}"."account_lockouts"
       ("key" varchar(255) PRIMARY KEY)`,
    );
  }, 180_000);

  afterAll(async () => {
    process.chdir(repository);
    vi.unstubAllEnvs();
    await client?.end();
    await lib?.db.$disconnect();
    await pool?.end();
    await database?.drop();
    if (folder) await rm(folder, { recursive: true, force: true });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    vi.stubEnv("SUPER_ADMIN_EMAILS", "");
    vi.stubEnv("SSO_DEFAULT_ORGANIZATION_ID", "");
    await client.query(
      `DROP TRIGGER IF EXISTS test_hook ON "${schema}"."userAssets";
       DROP TRIGGER IF EXISTS test_hook ON "${schema}"."user";
       DROP TRIGGER IF EXISTS test_hook ON "${schema}"."organization_purges";
       DROP TRIGGER IF EXISTS test_hook ON "${schema}"."asset"`,
    );
  });

  const tenant = () => lib.fixtures.createTenant(lib.db, client, lib.storage);
  const snapshot = () => lib.fixtures.databaseSnapshot(client);
  const files = () => lib.fixtures.fileSnapshot(uploads);
  const purge = (org: Tenant) => lib.purge(org.organizationId, org.slug);
  const preview = (org: Tenant) => lib.preview(org.organizationId, org.slug);
  const originals = (org: Tenant) =>
    org.files.filter((key) => !key.startsWith("thumbs/"));
  const purgeRecord = (org: Tenant) =>
    lib.db.organizationPurge.findUnique({
      where: { organizationId: org.organizationId },
    });

  /** The rows of an organization that are still there. */
  const remaining = async (org: Tenant) => {
    const rows = await snapshot();
    const own = lib.fixtures.mentions(org);
    return Object.entries(rows)
      .filter(([table]) => table !== "organization_purges")
      .flatMap(([table, list]) =>
        list.filter(own).map((row) => `${table} ${row}`),
      );
  };

  /**
   * Run a statement while a purge deletes from a table. A purge deletes twice,
   * first to look and then for good: `from` 2 leaves the first one alone.
   */
  async function hook(table: string, when: string, body: string, from = 1) {
    await client.query(
      `DROP SEQUENCE IF EXISTS "${schema}".test_calls;
       CREATE SEQUENCE "${schema}".test_calls;
       CREATE OR REPLACE FUNCTION "${schema}".test_hook() RETURNS trigger
       LANGUAGE plpgsql AS $$ BEGIN
         IF nextval('"${schema}".test_calls') >= ${from} THEN ${body}; END IF;
         RETURN NULL;
       END $$;
       CREATE TRIGGER test_hook ${when} ON "${schema}"."${table}"
       FOR EACH STATEMENT EXECUTE FUNCTION "${schema}".test_hook()`,
    );
  }

  /** Holds the real deletion at its start until `release` is called. */
  const pauseAtFirstDelete = () => pauseAt("userAssets", "BEFORE DELETE", 2);

  async function pauseAt(table: string, when: string, from: number) {
    await client.query(`SELECT pg_advisory_lock(${PAUSE})`);
    const wait = `PERFORM pg_advisory_xact_lock(${PAUSE})`;
    await hook(table, when, wait, from);
    return {
      reached: () =>
        vi.waitFor(
          async () => {
            const waiting = await client.query(
              `SELECT 1 FROM pg_locks WHERE locktype = 'advisory'
               AND objid = ${PAUSE} AND NOT granted`,
            );
            expect(waiting.rowCount).toBe(1);
          },
          { timeout: 30_000, interval: 50 },
        ),
      release: () => client.query(`SELECT pg_advisory_unlock(${PAUSE})`),
    };
  }

  it("leaves nothing of it and changes nothing else", DB_TEST, async () => {
    const [a, b] = [await tenant(), await tenant()];
    await lib.storage.upload("platform.txt", Buffer.from("x"), "text/plain");
    const before = await snapshot();
    const filesBefore = await files();
    const own = lib.fixtures.mentions(a);
    expect(await remaining(a)).not.toEqual([]);

    const planned = await preview(a);
    expect(await snapshot()).toEqual(before);
    expect(await files()).toEqual(filesBefore);

    const outcome = await purge(a);

    expect(await remaining(a)).toEqual([]);
    expect(lib.fixtures.without(await snapshot(), () => false)).toEqual(
      lib.fixtures.without(before, own),
    );
    expect(await files()).toEqual(
      Object.fromEntries(
        Object.entries(filesBefore).filter(([key]) => !a.files.includes(key)),
      ),
    );
    expect(Object.keys(await files())).toEqual(
      expect.arrayContaining([...b.files, "platform.txt"]),
    );

    expect(planned).toMatchObject({ done: false, dryRun: true });
    expect(outcome).toEqual({
      done: true,
      purge: {
        startedAt: expect.any(String),
        finishedAt: expect.any(String),
        rows: "rows" in planned ? planned.rows : null,
        files: originals(a).length,
      },
    });
    await expect(lib.assertNoPurge(a.organizationId)).rejects.toMatchObject({
      code: "purge_started",
      status: 409,
    });
    await expect(lib.assertNoPurge(b.organizationId)).resolves.toBeUndefined();

    // A repeat, also with an upload that arrived too late.
    const late = `${a.organizationId}-${randomUUID()}.png`;
    await lib.storage.upload(late, Buffer.from("late"), "image/png");
    const again = await purge(a);
    expect(again).toMatchObject({
      done: true,
      purge: { files: originals(a).length + 1 },
    });
    expect(existsSync(join(uploads, late))).toBe(false);
    await expect(preview(a)).resolves.toEqual(again);
  });

  it("shows before what it would do, in any state", DB_TEST, async () => {
    const a = await tenant();
    await lib.db.organization.update({
      where: { id: a.organizationId },
      data: { suspendedAt: null },
    });
    for (const part of ["data", "files"]) {
      await lib.db.audit_logs.create({
        data: {
          userId: a.adminId,
          action: "EXPORT",
          entity: "Organization",
          entityId: a.organizationId,
          details: JSON.stringify({ part }),
          createdAt: new Date("2026-05-01T10:00:00Z"),
        },
      });
    }
    await lib.db.audit_logs.create({
      data: {
        userId: a.adminId,
        action: "LOGIN",
        entity: "user",
        entityId: a.adminId,
        createdAt: new Date("2030-01-01T00:00:00Z"),
      },
    });
    const before = await snapshot();

    const result = await preview(a);

    expect(result).toMatchObject({
      done: false,
      dryRun: true,
      organization: {
        id: a.organizationId,
        slug: a.slug,
        status: "active",
        users: 3,
        admins: [
          {
            email: a.emails.find((email) => email.startsWith("Admin.")),
            lastSignInAt: "2030-01-01T00:00:00.000Z",
          },
        ],
      },
      files: { count: originals(a).length, bytes: a.bytes },
      ownStorage: {
        endpoint: expect.stringContaining(a.marker),
        bucket: expect.stringContaining(a.marker),
        files: 1,
      },
      lastExport: {
        dataAt: "2026-05-01T10:00:00.000Z",
        filesAt: "2026-05-01T10:00:00.000Z",
      },
      blockers: [{ code: "org_not_locked" }],
    });
    if (!("rows" in result)) throw new Error("No rows in the preview");
    expect(result.rows).toMatchObject({ organizations: 1, user: 3, asset: 2 });
    expect(await snapshot()).toEqual(before);
    await expect(purge(a)).rejects.toMatchObject({ code: "org_not_locked" });
    expect(await snapshot()).toEqual(before);
  });

  it("deletes rows that refer to each other within it", DB_TEST, async () => {
    const a = await tenant();
    const organizationId = a.organizationId;
    const parent = await lib.db.department.create({
      data: { name: `${a.marker}-parent`, organizationId },
    });
    await lib.db.department.create({
      data: { name: `${a.marker}-child`, organizationId, parentId: parent.id },
    });
    await lib.db.location.update({
      where: { locationid: a.ids.location[0] },
      data: { parentId: a.ids.location[0] },
    });

    await expect(purge(a)).resolves.toMatchObject({ done: true });
    await expect(
      lib.db.department.count({ where: { organizationId } }),
    ).resolves.toBe(0);
  });

  it("refuses without touching anything", DB_TEST, async () => {
    const a = await tenant();
    const before = await snapshot();
    const filesBefore = await files();
    const refused = async (code: string, confirm = a.slug) => {
      await expect(lib.purge(a.organizationId, confirm)).rejects.toMatchObject({
        code,
      });
      expect(await snapshot()).toEqual(before);
      expect(await files()).toEqual(filesBefore);
    };

    await refused("confirm_mismatch", `${a.slug}x`);
    await expect(lib.preview(a.organizationId, "other")).rejects.toMatchObject({
      code: "confirm_mismatch",
      status: 409,
    });
    await expect(lib.purge(randomUUID(), a.slug)).rejects.toMatchObject({
      code: "org_not_found",
      status: 404,
    });
    await expect(lib.preview(randomUUID(), a.slug)).rejects.toMatchObject({
      code: "org_not_found",
    });

    // Also a deactivated member's address, spelled differently.
    const { email } = await lib.db.user.update({
      where: { userid: a.deactivatedId },
      data: { email: `Gone.${a.marker}@Example.test` },
      select: { email: true },
    });
    Object.assign(before, await snapshot());
    vi.stubEnv("SUPER_ADMIN_EMAILS", `x@x.test, ${email!.toUpperCase()}`);
    await refused("platform_admin_member");
    await expect(preview(a)).resolves.toMatchObject({
      blockers: [{ code: "platform_admin_member" }],
    });
    vi.stubEnv("SUPER_ADMIN_EMAILS", "");

    vi.stubEnv(
      "SSO_DEFAULT_ORGANIZATION_ID",
      ` ${a.organizationId.toUpperCase()} `,
    );
    await refused("default_sso_organization");

    vi.stubEnv("SSO_DEFAULT_ORGANIZATION_ID", "");
    await lib.db.organization.update({
      where: { id: a.organizationId },
      data: { suspendedAt: new Date() },
    });
    await expect(purge(a)).rejects.toMatchObject({ code: "org_not_locked" });
    await expect(purgeRecord(a)).resolves.toBeNull();
  });

  it(
    "refuses while rows of others point into it, and names them",
    DB_TEST,
    async () => {
      const [a, b] = [await tenant(), await tenant()];
      // Keys that would set null, cascade, forbid or restrict.
      await lib.db.tickets.update({
        where: { id: b.ids.tickets[0] },
        data: { assignedTo: a.memberId },
      });
      await lib.db.assetReservation.update({
        where: { id: b.ids.asset_reservations[0] },
        data: { userId: a.memberId },
      });
      await lib.db.licence.update({
        where: { licenceid: b.ids.licence[0] },
        data: { licenceduserid: a.memberId },
      });
      await lib.db.component.update({
        where: { id: b.ids.components[0] },
        data: {
          supplierId: a.ids.supplier[0],
          categoryId: a.ids.component_categories[0],
        },
      });
      const before = await snapshot();
      const filesBefore = await files();
      const details = [
        { table: "asset_reservations", column: "userId", rows: 1 },
        { table: "components", column: "categoryId", rows: 1 },
        { table: "components", column: "supplierId", rows: 1 },
        { table: "licence", column: "licenceduserid", rows: 1 },
        { table: "tickets", column: "assignedTo", rows: 1 },
      ];

      await expect(purge(a)).rejects.toMatchObject({
        code: "foreign_references",
        status: 409,
        details,
      });
      await expect(preview(a)).resolves.toMatchObject({
        blockers: [{ code: "foreign_references", details }],
        rows: { user: 3 },
      });

      expect(await snapshot()).toEqual(before);
      expect(await files()).toEqual(filesBefore);
    },
  );

  it("refuses when others name one of its files", DB_TEST, async () => {
    const [a, b] = [await tenant(), await tenant()];
    const [first, second] = originals(a);
    await lib.db.asset_attachments.update({
      where: { id: b.ids.asset_attachments[0] },
      data: { filename: first },
    });
    // Only the thumbnail of one.
    await lib.db.accessory_attachments.update({
      where: { id: b.ids.accessory_attachments[0] },
      data: {
        thumbnailPath: `thumbs/${second.replace(/\.[^.]+$/, "")}_gallery.webp`,
      },
    });
    const before = await snapshot();
    const filesBefore = await files();

    await expect(purge(a)).rejects.toMatchObject({
      code: "foreign_references",
      details: [
        { table: "asset_attachments", column: "filename", rows: 1 },
        { table: "accessory_attachments", column: "filename", rows: 1 },
      ],
    });
    expect(await snapshot()).toEqual(before);
    expect(await files()).toEqual(filesBefore);
  });

  it(
    "refuses a row that names another organization's file",
    DB_TEST,
    async () => {
      const a = await tenant();
      await lib.db.asset_attachments.update({
        where: { id: a.ids.asset_attachments[0] },
        data: { filename: `${randomUUID()}-${randomUUID()}.png` },
      });
      const before = await snapshot();

      await expect(purge(a)).rejects.toMatchObject({
        code: "foreign_references",
      });
      expect(await snapshot()).toEqual(before);
    },
  );

  it("refuses when a table is missing from the list", DB_TEST, async () => {
    const a = await tenant();
    const before = await snapshot();
    const index = lib.tables.findIndex((table) => table.model === "Kit");
    const [kit] = lib.tables.splice(index, 1);
    try {
      await expect(purge(a)).rejects.toMatchObject({
        code: "foreign_references",
        details: [{ table: "kits", column: "organizationId", rows: 1 }],
      });
    } finally {
      lib.tables.splice(index, 0, kit);
    }
    expect(await snapshot()).toEqual(before);
  });

  it("undoes everything when the totals do not add up", DB_TEST, async () => {
    const a = await tenant();
    await client.query(
      `INSERT INTO "${schema}"."email_templates"
       ("name", "subject", "body", "updatedAt")
       VALUES ('total-check', 's', 'b', now()) ON CONFLICT DO NOTHING`,
    );
    // A row nobody listed goes away together with the listed ones.
    await hook(
      "user",
      "AFTER DELETE",
      `DELETE FROM "${schema}"."email_templates" WHERE name = 'total-check'`,
    );
    const before = await snapshot();

    await expect(preview(a)).rejects.toThrow("email_templates");
    await expect(purge(a)).rejects.toThrow("email_templates");

    expect(await snapshot()).toEqual(before);
  });

  it("lets others work while it deletes", DB_TEST, async () => {
    const [a, b] = [await tenant(), await tenant()];
    const pause = await pauseAtFirstDelete();

    const running = purge(a);
    await pause.reached();
    const asset = await lib.db.asset.create({
      data: {
        assetname: `${b.marker}-new`,
        assettag: `${b.marker}-new`,
        serialnumber: `${b.marker}-new`,
        creation_date: new Date(),
        organizationId: b.organizationId,
      },
    });
    await lib.db.audit_logs.create({
      data: {
        userId: b.adminId,
        action: "CREATE",
        entity: "asset",
        entityId: asset.assetid,
      },
    });
    await lib.db.user.update({
      where: { userid: b.memberId },
      data: { firstname: `${b.marker}-renamed` },
    });
    await pause.release();

    await expect(running).resolves.toMatchObject({ done: true });
    await expect(
      lib.db.asset.count({ where: { organizationId: b.organizationId } }),
    ).resolves.toBe(3);
    expect(await remaining(a)).toEqual([]);
  });

  it("undoes the deletion when one of its rows changes", DB_TEST, async () => {
    const a = await tenant();
    const pause = await pauseAtFirstDelete();

    const running = expect(purge(a)).rejects.toMatchObject({
      code: "purge_conflict",
      status: 409,
    });
    await pause.reached();
    await lib.db.asset.update({
      where: { assetid: a.ids.asset[0] },
      data: { assetname: `${a.marker}-changed` },
    });
    await pause.release();
    await running;

    await expect(
      lib.db.asset.count({ where: { organizationId: a.organizationId } }),
    ).resolves.toBe(2);
    await client.query(`DROP TRIGGER test_hook ON "${schema}"."userAssets"`);
    await expect(purge(a)).resolves.toMatchObject({ done: true });
    expect(await remaining(a)).toEqual([]);
  });

  /** What the billing service sends when a customer pays again. */
  const reactivate = (org: Tenant) => {
    vi.stubEnv("CONTROL_PLANE_SECRET", SECRET);
    vi.stubEnv(
      "NEW_ORG_ENTITLEMENTS",
      JSON.stringify({ features: [], maxAssets: 100, maxUsers: 3 }),
    );
    return lib.setStatus(
      new Request("http://localhost/api/internal", {
        method: "POST",
        headers: { authorization: `Bearer ${SECRET}` },
        body: JSON.stringify({ action: "reactivate" }),
      }),
      { params: Promise.resolve({ id: org.organizationId }) },
    );
  };

  it("cannot be reactivated while a purge starts", DB_TEST, async () => {
    const a = await tenant();
    // Locked by hand, so that the start itself has no reason to write the row.
    await lib.db.organization.update({
      where: { id: a.organizationId },
      data: { lockedAt: new Date() },
    });
    // The record is written at the end of the transaction that starts it.
    const pause = await pauseAt("organization_purges", "BEFORE INSERT", 1);

    const running = purge(a);
    await pause.reached();
    const answer = reactivate(a);
    // Long enough for a route that does not wait to go through.
    await new Promise((done) => setTimeout(done, 300));
    await pause.release();

    const response = await answer;
    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toMatchObject({
      code: "purge_started",
    });
    await expect(running).resolves.toMatchObject({ done: true });
  });

  it(
    "does not start when it is reactivated or renamed after the checks",
    DB_TEST,
    async () => {
      const a = await tenant();
      const list = lib.storage.list.bind(lib.storage);
      const afterTheChecks = (change: () => Promise<unknown>) =>
        vi.spyOn(lib.storage, "list").mockImplementationOnce(async (prefix) => {
          await change();
          return list(prefix);
        });
      const untouched = async () => {
        await expect(purgeRecord(a)).resolves.toBeNull();
        const member = { user: { organizationId: a.organizationId } };
        await expect(
          lib.db.sessions.count({ where: member }),
        ).resolves.toBeGreaterThan(0);
        expect(await files()).toMatchObject(
          Object.fromEntries(a.files.map((key) => [key, expect.anything()])),
        );
      };

      afterTheChecks(async () => {
        expect((await reactivate(a)).status).toBe(200);
      });
      await expect(purge(a)).rejects.toMatchObject({ code: "org_not_locked" });
      await untouched();

      await lib.db.organization.update({
        where: { id: a.organizationId },
        data: { lockedAt: new Date() },
      });
      afterTheChecks(() =>
        lib.db.organization.update({
          where: { id: a.organizationId },
          data: { slug: `${a.slug}-renamed` },
        }),
      );
      await expect(purge(a)).rejects.toMatchObject({
        code: "confirm_mismatch",
      });
      await untouched();
    },
  );

  it(
    "keeps the rows when it was unlocked after the start",
    DB_TEST,
    async () => {
      const a = await tenant();
      const remove = lib.storage.delete.bind(lib.storage);
      // No code does this today; the last check has to hold even so.
      vi.spyOn(lib.storage, "delete").mockImplementationOnce(async (key) => {
        await lib.db.organization.update({
          where: { id: a.organizationId },
          data: { lockedAt: null, suspendedAt: null },
        });
        await remove(key);
      });

      await expect(purge(a)).rejects.toMatchObject({ code: "org_not_locked" });
      await expect(
        lib.db.asset.count({ where: { organizationId: a.organizationId } }),
      ).resolves.toBe(2);
    },
  );

  it("deletes what is written about it meanwhile", DB_TEST, async () => {
    const [a, b] = [await tenant(), await tenant()];
    const webhook = await lib.db.webhook.create({
      data: { name: "operator", url: "https://hooks.example.test", events: [] },
    });
    const write = (organizationId: string) =>
      Promise.all([
        lib.db.webhookDelivery.create({
          data: {
            webhookId: webhook.id,
            event: "asset.updated",
            payload: { organizationId },
          },
        }),
        lib.db.intuneSyncLog.create({
          data: { organizationId, status: "success" },
        }),
      ]);
    const pause = await pauseAtFirstDelete();

    const running = purge(a);
    await pause.reached();
    await write(a.organizationId);
    await write(b.organizationId);
    await pause.release();

    await expect(running).resolves.toMatchObject({ done: true });
    expect(await remaining(a)).toEqual([]);
    await expect(
      lib.db.webhookDelivery.count({ where: { webhookId: webhook.id } }),
    ).resolves.toBe(1);

    // The same for something that comes even later.
    await write(a.organizationId);
    await purge(a);
    expect(await remaining(a)).toEqual([]);
  });

  it("runs only once at a time", DB_TEST, async () => {
    const a = await tenant();
    const pause = await pauseAtFirstDelete();

    const running = purge(a);
    await pause.reached();
    await expect(purge(a)).rejects.toMatchObject({
      code: "purge_running",
      status: 409,
    });
    await expect(preview(a)).rejects.toMatchObject({ code: "purge_running" });
    await pause.release();

    await expect(running).resolves.toMatchObject({ done: true });
  });

  it("finishes when two calls start together", DB_TEST, async () => {
    const a = await tenant();

    const results = await Promise.allSettled([purge(a), purge(a)]);
    for (const result of results) {
      if (result.status === "rejected") {
        expect(["purge_running", "purge_conflict"]).toContain(
          (result.reason as { code?: string }).code,
        );
      }
    }
    await expect(purge(a)).resolves.toMatchObject({ done: true });
    expect(await remaining(a)).toEqual([]);
  });

  it(
    "stops at a file it cannot delete, and goes on later",
    DB_TEST,
    async () => {
      const a = await tenant();
      const remove = lib.storage.delete.bind(lib.storage);
      const broken = originals(a)[1];
      vi.spyOn(lib.storage, "delete").mockImplementation(async (key) => {
        if (key === broken) throw new Error("storage down");
        await remove(key);
      });

      await expect(purge(a)).rejects.toMatchObject({
        code: "storage_failed",
        status: 503,
      });

      // Started, but every row except the sign-ins is still there.
      const organizationId = a.organizationId;
      const organization = await lib.db.organization.findUniqueOrThrow({
        where: { id: organizationId },
      });
      expect(organization.lockedAt).not.toBeNull();
      await expect(
        lib.db.user.count({ where: { organizationId, isActive: false } }),
      ).resolves.toBe(3);
      const member = { where: { user: { organizationId } } };
      await expect(lib.db.sessions.count(member)).resolves.toBe(0);
      await expect(lib.db.apiKey.count(member)).resolves.toBe(0);
      await expect(
        lib.db.scimToken.count({ where: { organizationId } }),
      ).resolves.toBe(0);
      await expect(
        lib.db.asset.count({ where: { organizationId } }),
      ).resolves.toBe(2);
      const record = await purgeRecord(a);
      expect(record?.finishedAt).toBeNull();
      expect(record?.files).toBeLessThan(originals(a).length);
      await expect(lib.assertNoPurge(organizationId)).rejects.toMatchObject({
        code: "purge_started",
      });

      vi.restoreAllMocks();
      const outcome = await purge(a);

      expect(outcome).toMatchObject({
        done: true,
        purge: {
          startedAt: record?.startedAt.toISOString(),
          files: originals(a).length,
          rows: { sessions: 1, api_keys: 1, scim_tokens: 1 },
        },
      });
      expect(await remaining(a)).toEqual([]);
    },
  );

  it("answers in time and goes on with the next call", DB_TEST, async () => {
    const a = await tenant();
    // Enough files for more than one batch.
    for (let i = 0; i < 25; i++) {
      const key = `${a.organizationId}-${randomUUID()}.txt`;
      await lib.storage.upload(key, Buffer.from("x"), "text/plain");
      a.files.push(key);
    }
    const now = Date.now;
    let later = 0;
    vi.spyOn(Date, "now").mockImplementation(() => now() + later);
    const remove = lib.storage.delete.bind(lib.storage);
    vi.spyOn(lib.storage, "delete").mockImplementation(async (key) => {
      later = 200_000;
      await remove(key);
    });

    const first = await purge(a);

    expect(first).toEqual({
      done: false,
      dryRun: false,
      purge: { startedAt: expect.any(String), finishedAt: null },
      filesLeft: a.files.length - 10,
    });
    await expect(
      lib.db.asset.count({ where: { organizationId: a.organizationId } }),
    ).resolves.toBe(2);

    vi.restoreAllMocks();
    await expect(purge(a)).resolves.toMatchObject({
      done: true,
      purge: { files: originals(a).length },
    });
  });

  it("undoes all rows when one cannot be deleted", DB_TEST, async () => {
    const a = await tenant();
    await hook("asset", "BEFORE DELETE", "RAISE EXCEPTION 'broken'", 2);

    await expect(purge(a)).rejects.toThrow("broken");
    await expect(
      lib.db.user.count({ where: { organizationId: a.organizationId } }),
    ).resolves.toBe(3);
    await expect(
      lib.db.asset.count({ where: { organizationId: a.organizationId } }),
    ).resolves.toBe(2);

    await client.query(`DROP TRIGGER test_hook ON "${schema}"."asset"`);
    await expect(purge(a)).resolves.toMatchObject({ done: true });
    expect(await remaining(a)).toEqual([]);
  });

  it(
    "says that the rows are gone when the last sweep fails",
    DB_TEST,
    async () => {
      const a = await tenant();
      const list = lib.storage.list.bind(lib.storage);
      vi.spyOn(lib.storage, "list").mockImplementation(async (prefix) => {
        const organization = await lib.db.organization.findUnique({
          where: { id: a.organizationId },
        });
        if (!organization) throw new Error("storage down");
        return list(prefix);
      });

      await expect(purge(a)).rejects.toMatchObject({
        code: "storage_failed",
        message: expect.stringContaining("The rows are gone"),
      });
      await expect(purge(a)).rejects.toMatchObject({ code: "storage_failed" });
      expect(await remaining(a)).toEqual([]);

      vi.restoreAllMocks();
      await expect(purge(a)).resolves.toMatchObject({
        done: true,
        purge: { finishedAt: expect.any(String) },
      });
    },
  );

  it(
    "answers as finished when another call got there first",
    DB_TEST,
    async () => {
      const a = await tenant();
      const list = lib.storage.list.bind(lib.storage);
      // The whole other call runs between the checks and the start of this one.
      vi.spyOn(lib.storage, "list").mockImplementationOnce(async (prefix) => {
        await purge(a);
        return list(prefix);
      });

      await expect(purge(a)).resolves.toMatchObject({
        done: true,
        purge: { files: originals(a).length },
      });
    },
  );
});
