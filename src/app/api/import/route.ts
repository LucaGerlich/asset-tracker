import { NextRequest, NextResponse } from "next/server";
import {
  isMaskedLicenceKey,
  MASKED_LICENCE_KEY_MESSAGE,
  sealLicenceKey,
} from "@/lib/licence-key";
import {
  DUPLICATE_ASSET_MESSAGE,
  isUniqueViolation,
} from "@/lib/asset-duplicate";
import { licenceKeyExists } from "@/lib/licence-key-duplicate";
import { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { invalidateCacheByPrefix } from "@/lib/cache";
import {
  requirePermission,
  isAdminActor,
  requireNotDemoMode,
  requireWritableOrg,
} from "@/lib/api-auth";
import { AppError, apiErrorResponse } from "@/lib/errors";
import { CsvError, decodeCsv, parseCsv } from "@/lib/csv";
import {
  ENTITY_FIELDS,
  REFERENCE_FIELDS,
  REQUIRED_FIELDS,
  extraColumns,
  matchColumns,
  IMPORT_ENTITIES,
  type ImportEntity,
  type Reference,
} from "@/lib/import-fields";
import { readRows, type ImportValues } from "@/lib/import-rows";
import {
  importColumnMappingSchema,
  importDefaultsSchema,
} from "@/lib/validation";
import { assertEmailAssignable } from "@/lib/email-ownership";
import { isSuperAdmin } from "@/lib/super-admin";
import { importJobSchema } from "@/lib/validation-organization";
import { createAuditLog, AUDIT_ACTIONS } from "@/lib/audit-log";
import { triggerWebhook } from "@/lib/webhooks";
import { notifyIntegrations } from "@/lib/integrations/slack-teams";
import {
  requireAssetCapacity,
  requireUserCapacity,
  withCapacity,
} from "@/lib/tenant-limits";
import { logger, logCatchError } from "@/lib/logger";
import {
  findForeignReference,
  foreignReferenceError,
} from "@/lib/org-references";
import { z } from "zod";
import { isValidUsername, USERNAME_AT_SIGN_MESSAGE } from "@/lib/username";
import bcrypt from "bcryptjs";
import crypto from "crypto";

/**
 * A problem with a row's own data or the import's setup, reported by this file.
 * Its message is written for the user and is stored on the import job as is.
 */
class ImportRowError extends Error {}

/** Upper bounds that keep a single import request from exhausting the server. */
const MAX_IMPORT_FILE_BYTES = 5 * 1024 * 1024;
const MAX_IMPORT_ROWS = 5000;

const ROW_FAILED_MESSAGE = "Row could not be imported";

/** Cached lists and counts an import of the entity makes stale. */
const CACHE_PREFIXES: Record<ImportEntity, string[]> = {
  asset: ["assets_all", "asset_count", "asset_status_distribution"],
  accessory: [
    "accessories_all",
    "accessory_count",
    "accessory_status_distribution",
  ],
  consumable: ["consumables_all"],
  licence: ["licences_all"],
  user: ["users", "user_count"],
  location: ["locations"],
};

/**
 * What a user may read about a failed row. Messages this code writes itself
 * (ImportRowError) and typed application errors (email conflict, reserved
 * address) pass through. Known Prisma errors map to a fixed sentence. Anything
 * else (query text, table and column names, connection details) is replaced
 * and only logged.
 */
function describeRowError(error: unknown): {
  message: string;
  unexpected: boolean;
} {
  if (error instanceof ImportRowError || error instanceof AppError) {
    return { message: error.message, unexpected: false };
  }
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2002") {
      return {
        message: "A record with the same unique value already exists",
        unexpected: false,
      };
    }
    if (error.code === "P2003") {
      return {
        message: "A referenced record does not exist",
        unexpected: false,
      };
    }
  }
  return { message: ROW_FAILED_MESSAGE, unexpected: true };
}

export async function GET(_req: NextRequest) {
  try {
    const authUser = await requirePermission("import:execute");

    const jobs = await prisma.importJob.findMany({
      where: {
        userId: authUser.id!,
      },
      orderBy: { createdAt: "desc" },
      take: 50,
    });

    return NextResponse.json(jobs);
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    logger.error("Error fetching import jobs", { error });
    return NextResponse.json(
      { error: "Failed to fetch import jobs" },
      { status: 500 },
    );
  }
}

function badRequest(error: string, extra: Record<string, unknown> = {}) {
  return NextResponse.json({ error, ...extra }, { status: 400 });
}

/** A JSON form field, or `undefined` when it is not valid JSON. */
function parseJsonField(value: FormDataEntryValue | null): unknown {
  if (value === null) return null;
  try {
    return JSON.parse(String(value));
  } catch {
    return undefined;
  }
}

function listWords(words: string[]): string {
  return words.length > 1
    ? `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`
    : words.join("");
}

// Create a new import job (CSV processing)
export async function POST(req: NextRequest) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;
    const authUser = await requirePermission("import:execute");
    await requireWritableOrg(authUser);

    const importUser = await prisma.user.findUnique({
      where: { userid: authUser.id! },
      select: { organizationId: true },
    });
    const importOrgId = importUser?.organizationId || null;

    const formData = await req.formData().catch(() => null);
    const file = formData?.get("file");
    const entityType = formData?.get("entityType");

    if (!(file instanceof File) || !entityType) {
      return badRequest("File and entityType are required");
    }

    // Column mapping (field name → CSV column index) and default references
    const rawMapping = parseJsonField(formData!.get("columnMapping"));
    if (rawMapping === undefined) {
      return badRequest("Invalid columnMapping JSON");
    }
    let columnMapping: Record<string, number> | null = null;
    if (formData!.has("columnMapping")) {
      const result = importColumnMappingSchema.safeParse(rawMapping);
      if (!result.success) return badRequest("Invalid columnMapping");
      columnMapping = result.data;
    }
    const defaultsResult = importDefaultsSchema.safeParse(
      formData!.has("defaults")
        ? parseJsonField(formData!.get("defaults"))
        : {},
    );
    if (!defaultsResult.success) return badRequest("Invalid default values");
    const defaults = defaultsResult.data;

    if (file.size > MAX_IMPORT_FILE_BYTES) {
      return badRequest(
        `File too large. Maximum size is ${MAX_IMPORT_FILE_BYTES / (1024 * 1024)} MB`,
      );
    }

    const input = importJobSchema.safeParse({
      entityType,
      fileName: file.name,
      fileSize: file.size,
    });
    if (!input.success) {
      return badRequest("Choose an entity type and a CSV file with content");
    }
    const entity: ImportEntity = input.data.entityType;

    const { headers, rows } = parseCsv(
      decodeCsv(new Uint8Array(await file.arrayBuffer())),
    );
    const rowCount = rows.length;

    if (rowCount === 0) {
      return badRequest("CSV must have a header row and at least one data row");
    }
    if (rowCount > MAX_IMPORT_ROWS) {
      return badRequest(
        `Too many rows. Maximum is ${MAX_IMPORT_ROWS} data rows per import`,
      );
    }

    // Only fields the entity knows are read, mapped or found by header.
    const known = new Set([
      ...ENTITY_FIELDS[entity],
      ...(REFERENCE_FIELDS[entity] ?? []).map((reference) => reference.field),
    ]);
    const mapping = {
      ...extraColumns(entity, headers),
      ...Object.fromEntries(
        Object.entries(
          columnMapping ?? matchColumns(entity, headers, { guess: false }),
        ).filter(([field, index]) => known.has(field) && index >= 0),
      ),
    };

    // Validate that required fields are either mapped or present in headers
    const missingRequired = REQUIRED_FIELDS[entity].filter(
      (field) => mapping[field] === undefined,
    );
    if (missingRequired.length > 0) {
      return badRequest(
        `${columnMapping ? "Missing required field mappings" : "Missing required fields"}: ${missingRequired.join(", ")}`,
        { expectedFields: ENTITY_FIELDS[entity], receivedFields: headers },
      );
    }

    const { records, ambiguous } = readRows(entity, headers, rows, mapping);
    if (ambiguous.length > 0) {
      return badRequest(`Nothing was imported. ${ambiguous.join(" ")}`);
    }

    // Nothing is assigned on its own: a reference without a column needs the
    // user's choice, and the choice has to be one of the organization's.
    const references: Reference[] = REFERENCE_FIELDS[entity] ?? [];
    const unchosen = references.filter(
      ({ field }) => mapping[field] === undefined && !defaults[field],
    );
    if (unchosen.length > 0) {
      return badRequest(
        `Choose a default ${listWords(unchosen.map(({ label }) => label))}: the file has no column for ${unchosen.length > 1 ? "them" : "it"}.`,
      );
    }
    const foreign = await findForeignReference(
      importOrgId,
      Object.fromEntries(
        references.map(({ kind, field }) => [kind, defaults[field]]),
      ),
    );
    if (foreign) return badRequest(foreignReferenceError(foreign).error);

    // Fast refusal when the whole file cannot fit; each row is counted again
    // under the organization lock when it is created.
    if (entity === "asset") {
      await requireAssetCapacity(importOrgId, rowCount);
    } else if (entity === "user") {
      await requireUserCapacity(importOrgId, rowCount);
    }

    const job = await prisma.importJob.create({
      data: {
        userId: authUser.id!,
        entityType: entity,
        fileName: input.data.fileName,
        fileSize: input.data.fileSize,
        totalRows: rowCount,
        status: "processing",
        startedAt: new Date(),
      },
    });

    // Imported users may only claim a reserved (super-admin) address when the
    // importer is a super-admin themselves. Resolved once, not per row.
    const callerIsSuperAdmin =
      entity === "user" && authUser.apiKeyId === undefined
        ? await isSuperAdmin(authUser)
        : false;
    // import:execute can be granted to a plain role; only an admin may mint
    // admins from the file.
    const context: ImportContext = {
      organizationId: importOrgId,
      defaults,
      callerIsSuperAdmin,
      callerIsAdmin: isAdminActor(authUser),
    };

    // Process rows (in a real app, this would be done asynchronously)
    const errors: { row: number; error: string }[] = [];
    let successCount = 0;

    for (const [i, record] of records.entries()) {
      try {
        if (record.problems.length > 0) {
          throw new ImportRowError(record.problems.join(" "));
        }
        await createEntity(entity, record.values, context);
        successCount++;
      } catch (err) {
        const { message, unexpected } = describeRowError(err);
        if (unexpected) {
          logger.error("Import row failed", {
            row: record.line,
            entityType: entity,
            error: err,
          });
        }
        errors.push({ row: record.line, error: message });
      }

      if ((i + 1) % 10 === 0) {
        await prisma.importJob.update({
          where: { id: job.id },
          data: {
            processedRows: i + 1,
            successCount,
            errorCount: errors.length,
          },
        });
      }
    }

    if (successCount > 0) {
      await Promise.all(
        CACHE_PREFIXES[entity].map((prefix) =>
          invalidateCacheByPrefix(prefix).catch(() => {}),
        ),
      );
    }

    const allFailed = errors.length === rowCount;

    // Finalize job
    const completedJob = await prisma.importJob.update({
      where: { id: job.id },
      data: {
        processedRows: rowCount,
        successCount,
        errorCount: errors.length,
        status: allFailed ? "failed" : "completed",
        errors: errors.length > 0 ? errors : null,
        completedAt: new Date(),
      },
    });

    await createAuditLog({
      userId: authUser.id!,
      action: AUDIT_ACTIONS.CREATE,
      entity: "ImportJob",
      entityId: job.id,
      details: {
        entityType: entity,
        fileName: input.data.fileName,
        totalRows: rowCount,
        successCount,
        errorCount: errors.length,
      },
    });

    // Trigger webhook
    const webhookEvent = allFailed ? "import.failed" : "import.completed";
    await triggerWebhook(
      webhookEvent,
      {
        jobId: job.id,
        entityType: entity,
        totalRows: rowCount,
        successCount,
        errorCount: errors.length,
      },
      importOrgId,
    );
    notifyIntegrations(webhookEvent, {
      entityType: entity,
      successCount,
      errorCount: errors.length,
      totalRows: rowCount,
    }).catch(logCatchError("Integration notification failed"));

    return NextResponse.json(completedJob, { status: 201 });
  } catch (error) {
    if (error instanceof CsvError) return badRequest(error.message);
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    logger.error("Error processing import", { error });
    return NextResponse.json(
      { error: "Failed to process import" },
      { status: 500 },
    );
  }
}

export async function OPTIONS(req: NextRequest) {
  const entityType = req.nextUrl.searchParams.get("entityType");
  const entity = IMPORT_ENTITIES.find((known) => known === entityType);

  if (!entity) {
    return NextResponse.json({
      availableEntities: IMPORT_ENTITIES,
      entityFields: ENTITY_FIELDS,
    });
  }

  return NextResponse.json({
    entityType: entity,
    fields: ENTITY_FIELDS[entity],
    requiredFields: REQUIRED_FIELDS[entity],
  });
}

interface ImportContext {
  organizationId: string | null;
  defaults: z.infer<typeof importDefaultsSchema>;
  callerIsSuperAdmin: boolean;
  callerIsAdmin: boolean;
}

/**
 * The references of one row: its own columns, else the chosen defaults. Ids
 * from the file must belong to the importing organization.
 */
async function rowReferences<Field extends Reference["field"]>(
  entity: ImportEntity,
  values: ImportValues,
  { organizationId, defaults }: ImportContext,
): Promise<Record<Field, string>> {
  const references = REFERENCE_FIELDS[entity] ?? [];
  const result: Record<string, string> = {};
  const fromFile: Record<string, string> = {};
  for (const { field, kind, label } of references) {
    const own = values[field];
    if (typeof own === "string") {
      if (!z.guid().safeParse(own).success) {
        throw new ImportRowError(foreignReferenceError(kind).error);
      }
      fromFile[kind] = own;
      result[field] = own;
    } else if (defaults[field]) {
      result[field] = defaults[field];
    } else {
      throw new ImportRowError(
        `No ${label} in this row. Fill the column or choose a default ${label}.`,
      );
    }
  }
  const foreign = await findForeignReference(organizationId, fromFile);
  if (foreign) throw new ImportRowError(foreignReferenceError(foreign).error);
  return result as Record<Field, string>;
}

async function createEntity(
  entity: ImportEntity,
  values: ImportValues,
  context: ImportContext,
): Promise<void> {
  const { organizationId, callerIsSuperAdmin, callerIsAdmin } = context;
  const now = new Date();
  // readRows() parsed each typed field, so the type follows from the field.
  const text = (field: string) => (values[field] ?? null) as string | null;
  const number = (field: string) => (values[field] ?? null) as number | null;
  const date = (field: string) => (values[field] ?? null) as Date | null;
  const flag = (field: string) => (values[field] ?? null) as boolean | null;

  switch (entity) {
    case "asset":
      try {
        await withCapacity(organizationId, "assets", (tx) =>
          tx.asset.create({
            data: {
              assetname: text("assetname")!,
              assettag: text("assettag")!,
              serialnumber: text("serialnumber")!,
              specs: text("specs"),
              notes: text("notes"),
              purchaseprice: number("purchaseprice"),
              purchasedate: date("purchasedate"),
              mobile: flag("mobile"),
              requestable: flag("requestable"),
              creation_date: now,
              organizationId,
            },
          }),
        );
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw new ImportRowError(DUPLICATE_ASSET_MESSAGE);
        }
        throw error;
      }
      break;

    case "accessory": {
      const references = await rowReferences<
        | "manufacturerid"
        | "supplierid"
        | "statustypeid"
        | "locationid"
        | "modelid"
        | "accessoriecategorytypeid"
      >(entity, values, context);
      await prisma.accessories.create({
        data: {
          accessoriename: text("accessoriename")!,
          accessorietag: text("accessorietag") ?? `ACC-${Date.now()}`,
          purchaseprice: number("purchaseprice"),
          purchasedate: date("purchasedate"),
          requestable: flag("requestable") ?? false,
          creation_date: now,
          ...references,
          organizationId,
        },
      });
      break;
    }

    case "consumable": {
      const references = await rowReferences<
        "manufacturerid" | "supplierid" | "consumablecategorytypeid"
      >(entity, values, context);
      await prisma.consumable.create({
        data: {
          consumablename: text("consumablename")!,
          purchaseprice: number("purchaseprice"),
          purchasedate: date("purchasedate"),
          quantity: number("quantity") ?? 0,
          minQuantity: number("minQuantity") ?? 0,
          creation_date: now,
          ...references,
          organizationId,
        },
      });
      break;
    }

    case "licence": {
      const references = await rowReferences<
        "manufacturerid" | "supplierid" | "licencecategorytypeid"
      >(entity, values, context);
      const licKey = text("licencekey");
      if (licKey && isMaskedLicenceKey(licKey)) {
        throw new ImportRowError(MASKED_LICENCE_KEY_MESSAGE);
      }
      if (licKey && (await licenceKeyExists(organizationId, licKey))) {
        throw new ImportRowError(
          "A licence with this key already exists in your organization",
        );
      }
      const sealedKey = licKey ? sealLicenceKey(licKey) : null;
      await prisma.licence.create({
        data: {
          licencekey: sealedKey?.licencekey ?? null,
          licencekeyHash: sealedKey?.licencekeyHash ?? null,
          licensedtoemail: text("licensedtoemail"),
          purchaseprice: number("purchaseprice"),
          purchasedate: date("purchasedate"),
          expirationdate: date("expirationdate"),
          notes: text("notes"),
          requestable: flag("requestable") ?? false,
          seatCount: number("seatcount") ?? 1,
          creation_date: now,
          ...references,
          organizationId,
        },
      });
      break;
    }

    case "user": {
      const username = text("username");
      const address = text("email");
      // Accounts created by invitation or single sign-on use their address as
      // the username. Only the row's own address: no other may be claimed.
      if (
        username &&
        !isValidUsername(username) &&
        username.toLowerCase() !== address?.toLowerCase()
      ) {
        throw new ImportRowError(USERNAME_AT_SIGN_MESSAGE);
      }
      // A rejected address fails only this row; the import job records it.
      const email = address
        ? await assertEmailAssignable(address, { callerIsSuperAdmin })
        : null;
      const randomPassword = await bcrypt.hash(
        crypto.randomBytes(32).toString("hex"),
        10,
      );
      const newUser = await withCapacity(organizationId, "users", (tx) =>
        tx.user.create({
          data: {
            username,
            email,
            firstname: text("firstname")!,
            lastname: text("lastname")!,
            password: randomPassword,
            // An importer without admin rights cannot create admins: the column
            // is ignored for them.
            isadmin: callerIsAdmin && flag("isadmin") === true,
            canrequest: flag("canrequest") ?? true,
            creation_date: now,
            organizationId,
          },
        }),
      );
      // Mirror to accounts.password — imported users still need a credential row
      // for the BetterAuth password-reset flow to find them.
      await prisma.accounts
        .create({
          data: {
            userId: newUser.userid,
            providerId: "credential",
            accountId: newUser.userid,
            password: randomPassword,
          },
        })
        .catch(logCatchError("BetterAuth credential sync failed"));
      break;
    }

    case "location":
      await prisma.location.create({
        data: {
          locationname: text("locationname")!,
          street: text("street"),
          housenumber: text("housenumber"),
          city: text("city"),
          country: text("country"),
          creation_date: now,
          organizationId,
        },
      });
      break;
  }
}

export const dynamic = "force-dynamic";
