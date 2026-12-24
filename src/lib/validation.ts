import { z } from "zod";
import { NextResponse } from "next/server";
import { getEntitiesWithCustomFields } from "@/lib/entity-registry";
import { usernameSchema } from "@/lib/username";
import {
  MIN_PASSWORD_LENGTH,
  MIN_PASSWORD_MESSAGE,
} from "@/lib/password-policy";
import {
  workflowActionsField,
  workflowConditionsField,
} from "@/lib/workflow-rule-schema";
import { TICKET_PRIORITIES, TICKET_STATUSES } from "@/lib/ticket-options";

/**
 * Validate request body against a Zod schema.
 * Returns parsed data on success, or a NextResponse with 400 status and
 * field-level error messages on failure.
 *
 * Usage:
 *   const data = validateBody(schema, body);
 *   if (data instanceof NextResponse) return data;
 *   // data is now the parsed & typed result
 */
export function validateBody<T extends z.ZodTypeAny>(
  schema: T,
  data: unknown,
): z.infer<T> | NextResponse {
  const result = schema.safeParse(data);
  if (result.success) {
    return result.data;
  }

  const fieldErrors: Record<string, string[]> = {};
  for (const issue of result.error.issues) {
    const path = issue.path.join(".") || "_root";
    if (!fieldErrors[path]) fieldErrors[path] = [];
    fieldErrors[path].push(issue.message);
  }

  return NextResponse.json(
    { error: "Validation failed", fields: fieldErrors },
    { status: 400 },
  );
}

/** Largest value of a Postgres integer column. */
const MAX_INT = 2_147_483_647;

const uuidField = z.guid("Must be a valid UUID");
const optionalUuid = z.guid("Must be a valid UUID").optional().nullable();
const trimmedString = z.string().trim().min(1, "Required");
const optionalString = z.string().trim().optional().nullable();
/**
 * A number, or the numeric string a form field holds. Anything else is refused:
 * z.coerce would turn true into 1 and [] into 0.
 */
const numberValue = (schema: z.ZodNumber) =>
  z.preprocess(
    (value) => (typeof value === "string" ? Number(value) : value),
    schema,
  );
/** A Postgres text column cannot hold a NUL character. */
export const dbText = z
  .string()
  .refine((value) => !value.includes("\0"), "Must not contain NUL characters");
/** An ISO date or date-time; an empty form field means no date. */
const optionalIsoDate = z
  .preprocess(
    (value) => (value === "" ? null : value),
    z
      .union([z.iso.date(), z.iso.datetime({ offset: true, local: true })])
      .nullable(),
  )
  .optional();

const ASSET_DATE_LABELS = {
  purchasedate: "Purchase date",
  warrantyExpires: "Warranty expiry",
  expectedReturn: "Expected return date",
} as const;

/** The sentence for the first asset date in a request body that is not one. */
export function invalidDateMessage(body: unknown): string | null {
  const values = (body ?? {}) as Record<string, unknown>;
  for (const [field, label] of Object.entries(ASSET_DATE_LABELS)) {
    if (!optionalIsoDate.safeParse(values[field]).success) {
      return `${label} must be a date in the format YYYY-MM-DD`;
    }
  }
  return null;
}
const parseableDate = z
  .string()
  .refine((value) => !Number.isNaN(Date.parse(value)), "Must be a valid date");
// A form sends "" for a date left empty.
const optionalDate = z
  .union([parseableDate, z.literal("")])
  .optional()
  .nullable();

export const loginSchema = z.object({
  username: z
    .string()
    .min(3, "Username must be at least 3 characters")
    .max(50, "Username too long"),
  password: z.string().min(1, "Password is required"),
});

// The messages name their field: they are shown to the user as they are.
const personName = (label: string) =>
  z
    .string(`${label} is required`)
    .min(1, `${label} is required`)
    .max(100, `${label} must be 100 characters or less`);
const INVALID_EMAIL_MESSAGE = "Enter a valid email address";
const EMAIL_REQUIRED_MESSAGE = "An email address is required";
const userPassword = z
  .string()
  .min(MIN_PASSWORD_LENGTH, MIN_PASSWORD_MESSAGE)
  .max(128, "Password must be 128 characters or less");
const languageField = z
  .string()
  .max(50, "Language must be 50 characters or less")
  .nullable()
  .optional();

export const createUserSchema = z.object({
  username: usernameSchema,
  // Needed to sign in, so no account is created without one.
  email: z
    .string(EMAIL_REQUIRED_MESSAGE)
    .min(1, { error: EMAIL_REQUIRED_MESSAGE, abort: true })
    .email(INVALID_EMAIL_MESSAGE),
  firstname: personName("First name"),
  lastname: personName("Last name"),
  password: userPassword.optional(),
  isadmin: z.boolean().default(false),
  canrequest: z.boolean().default(true),
  lan: languageField,
  passwordMode: z.enum(["generate", "manual", "invite"]).default("manual"),
  accessExpiresAt: z.string().datetime({ offset: true }).optional().nullable(),
});

export const updateUserSchema = z.object({
  username: usernameSchema.nullable().optional(),
  email: z.string().email(INVALID_EMAIL_MESSAGE).optional().nullable(),
  firstname: personName("First name").optional(),
  lastname: personName("Last name").optional(),
  password: userPassword.optional(),
  isadmin: z.boolean().optional(),
  canrequest: z.boolean().optional(),
  // Admin only: the route's non-admin schema omits it.
  isActive: z.boolean().optional(),
  lan: languageField,
  departmentId: z.guid().optional().nullable(),
  accessExpiresAt: z.string().datetime({ offset: true }).optional().nullable(),
});

export const createReportScheduleSchema = z.object({
  reportType: z.enum(["summary", "depreciation", "warranty", "tco"]),
  frequency: z.enum(["daily", "weekly", "monthly"]),
  format: z.enum(["csv", "xlsx"]),
});

const USEFUL_LIFE_MESSAGE = "Useful life must be 1 to 50 whole years";
const SALVAGE_MESSAGE = "Salvage value must be 0 to 100 percent";

export const updateDepreciationSettingsSchema = z.object({
  method: z.enum(["straight_line", "declining_balance", "sum_of_years"]),
  usefulLifeYears: z
    .number({ error: USEFUL_LIFE_MESSAGE })
    .int(USEFUL_LIFE_MESSAGE)
    .min(1, USEFUL_LIFE_MESSAGE)
    .max(50, USEFUL_LIFE_MESSAGE),
  salvagePercent: z
    .number({ error: SALVAGE_MESSAGE })
    .min(0, SALVAGE_MESSAGE)
    .max(100, SALVAGE_MESSAGE),
});

export const saveDepreciationSettingsSchema =
  updateDepreciationSettingsSchema.extend({ categoryId: z.guid() });

export const deleteAssetCategoryTypeSchema = z.object({
  assetcategorytypeid: z.guid(),
});

export const deleteAccessoryCategoryTypeSchema = z.object({
  accessoriecategorytypeid: z.guid(),
});

export const deleteConsumableCategoryTypeSchema = z.object({
  consumablecategorytypeid: z.guid(),
});

export const deleteLicenceCategoryTypeSchema = z.object({
  licencecategorytypeid: z.guid(),
});

export const updateReportScheduleSchema = z.object({
  id: z.guid(),
  isActive: z.boolean().optional(),
  frequency: createReportScheduleSchema.shape.frequency.optional(),
  format: createReportScheduleSchema.shape.format.optional(),
});

/**
 * Values of custom fields by field id, sent with the record they belong to.
 * Types, lengths and required fields are checked against the organization's
 * definitions in lib/custom-fields.
 */
const customFieldInput = z
  .record(z.string(), z.string().nullable(), {
    message: "customFields must be an object keyed by field id",
  })
  .optional();

export const createAssetSchema = z.object({
  customFields: customFieldInput,
  assetname: trimmedString.max(255),
  assettag: trimmedString.max(50),
  serialnumber: trimmedString.max(100),
  modelid: optionalUuid,
  specs: optionalString,
  notes: optionalString,
  purchaseprice: numberValue(z.number().nonnegative("Must be >= 0"))
    .optional()
    .nullable(),
  purchasedate: optionalIsoDate,
  mobile: z.boolean().optional().nullable(),
  requestable: z.boolean().optional().nullable(),
  assetcategorytypeid: optionalUuid,
  statustypeid: optionalUuid,
  supplierid: optionalUuid,
  locationid: optionalUuid,
  manufacturerid: optionalUuid,
  warrantyMonths: numberValue(z.number().int().nonnegative())
    .optional()
    .nullable(),
  warrantyExpires: optionalIsoDate,
});

export const updateAssetSchema = z.object({
  customFields: customFieldInput,
  assetid: uuidField,
  assetname: trimmedString.max(255).optional(),
  assettag: trimmedString.max(50).optional(),
  serialnumber: trimmedString.max(100).optional(),
  modelid: optionalUuid,
  specs: optionalString,
  notes: optionalString,
  purchaseprice: numberValue(z.number().nonnegative()).optional().nullable(),
  purchasedate: optionalIsoDate,
  mobile: z.boolean().optional().nullable(),
  requestable: z.boolean().optional().nullable(),
  assetcategorytypeid: optionalUuid,
  statustypeid: optionalUuid,
  supplierid: optionalUuid,
  locationid: optionalUuid,
  manufacturerid: optionalUuid,
  warrantyMonths: numberValue(z.number().int().nonnegative())
    .optional()
    .nullable(),
  warrantyExpires: optionalIsoDate,
  _expectedVersion: optionalDate,
});

export const createAccessorySchema = z.object({
  customFields: customFieldInput,
  accessoriename: z.string().min(1).max(255),
  accessorietag: z.string().min(1).max(50),
  purchaseprice: numberValue(z.number().nonnegative()).nullable().optional(),
  purchasedate: optionalDate,
  requestable: z.boolean().nullable().optional(),
  manufacturerid: z.guid(),
  statustypeid: z.guid(),
  accessoriecategorytypeid: z.guid(),
  locationid: z.guid(),
  supplierid: z.guid(),
  modelid: z.guid(),
});

export const updateAccessorySchema = createAccessorySchema.partial();

const SEAT_COUNT_MESSAGE = "Seat count must be a whole number of 1 or more";

export const createLicenseSchema = z.object({
  customFields: customFieldInput,
  licencekey: z.string().max(255).nullable().optional(),
  licenceduserid: z.guid().nullable().optional(),
  licensedtoemail: z.string().email().nullable().optional(),
  // An empty form field clears the price instead of becoming 0.
  purchaseprice: z
    .preprocess(
      (value) => (value === "" ? null : value),
      numberValue(z.number().nonnegative()).nullable(),
    )
    .optional(),
  seatCount: z
    .number({ error: SEAT_COUNT_MESSAGE })
    .int(SEAT_COUNT_MESSAGE)
    .min(1, SEAT_COUNT_MESSAGE)
    .max(MAX_INT, SEAT_COUNT_MESSAGE)
    .optional(),
  purchasedate: optionalDate,
  expirationdate: optionalDate,
  notes: z.string().nullable().optional(),
  requestable: z.boolean().nullable().optional(),
  licencecategorytypeid: z.guid(),
  manufacturerid: z.guid(),
  supplierid: z.guid(),
});

export const updateLicenseSchema = createLicenseSchema.partial();

export const licenceUpdateRequestSchema = updateLicenseSchema.extend({
  licenceid: uuidField,
  _expectedVersion: optionalDate,
});

export const licenceAssignSchema = z.object({
  licenceId: uuidField,
  userId: uuidField,
});

/** With a userId that person's holding ends, without one the assigned user's. */
export const licenceUnassignSchema = z.object({
  licenceId: uuidField,
  userId: uuidField.optional(),
});

export const createConsumableSchema = z.object({
  customFields: customFieldInput,
  consumablename: z.string().min(1).max(255),
  consumablecategorytypeid: z.guid(),
  manufacturerid: z.guid(),
  supplierid: z.guid(),
  purchaseprice: numberValue(z.number().nonnegative()).nullable().optional(),
  purchasedate: optionalDate,
  minQuantity: z.number().int().nonnegative().nullable().optional(),
  quantity: z.number().int().nonnegative().nullable().optional(),
});

export const updateConsumableSchema = createConsumableSchema.partial().extend({
  // The columns are not nullable; creating without a value means 0.
  quantity: z.number().int().nonnegative().optional(),
  minQuantity: z.number().int().nonnegative().optional(),
});

export const consumableUpdateRequestSchema = updateConsumableSchema.extend({
  consumableid: uuidField,
  _expectedVersion: optionalDate,
});

export const consumableRestockSchema = z.object({
  consumableid: uuidField,
  addQuantity: z.number().int().positive().max(MAX_INT),
});

export const consumableCheckoutSchema = z.object({
  consumableId: uuidField,
  userId: uuidField,
  quantity: z.number().int().positive("Must be a positive integer").default(1),
  notes: optionalString,
});

export const createManufacturerSchema = z.object({
  manufacturername: z.string().min(1).max(255),
});

export const updateManufacturerSchema = createManufacturerSchema.partial();

export const createSupplierSchema = z.object({
  suppliername: z.string().min(1).max(255),
  lastname: z.string().max(255).nullable().optional(),
  firstname: z.string().max(255).nullable().optional(),
  salutation: z.string().max(50).nullable().optional(),
  email: z.string().email().nullable().optional(),
  phonenumber: z.string().max(50).nullable().optional(),
  website: z.string().url().max(500).nullable().optional(),
});

export const updateSupplierSchema = createSupplierSchema.partial();

export const createLocationSchema = z.object({
  locationname: z.string().min(1).max(255),
  street: z.string().max(255).nullable().optional(),
  housenumber: z.string().max(50).nullable().optional(),
  city: z.string().max(255).nullable().optional(),
  country: z.string().max(255).nullable().optional(),
  parentId: z.guid().nullable().optional(),
});

export const updateLocationSchema = createLocationSchema.partial();

export const createAssetCategoryTypeSchema = z.object({
  assetcategorytypename: z.string().min(1).max(255),
});

export const updateAssetCategoryTypeSchema =
  createAssetCategoryTypeSchema.partial();

export const createAccessoryCategoryTypeSchema = z.object({
  accessoriecategorytypename: z.string().min(1).max(255),
});

export const updateAccessoryCategoryTypeSchema =
  createAccessoryCategoryTypeSchema.partial();

export const createConsumableCategoryTypeSchema = z.object({
  consumablecategorytypename: z.string().min(1).max(255),
});

export const updateConsumableCategoryTypeSchema =
  createConsumableCategoryTypeSchema.partial();

export const createLicenceCategoryTypeSchema = z.object({
  licencecategorytypename: z.string().min(1).max(255),
});

export const updateLicenceCategoryTypeSchema =
  createLicenceCategoryTypeSchema.partial();

export const createModelSchema = z.object({
  modelname: z.string().min(1).max(255),
  modelnumber: z.string().max(255).nullable().optional(),
});

export const updateModelSchema = createModelSchema.partial();

export const createStatusTypeSchema = z.object({
  statustypename: z.string().min(1).max(255),
  // The column is VarChar(7). Not limited to hex: the edit form sends the
  // stored value back, whatever it is.
  color: z.string().max(7).nullish(),
  isDefault: z.boolean().nullish(),
});

export const updateStatusTypeSchema = createStatusTypeSchema.partial();

export const uuidSchema = z.guid();

export const paginationSchema = z.object({
  page: z.number().int().positive().default(1),
  limit: z.number().int().positive().max(100).default(20),
});

export const createApprovalSchema = z.object({
  entityType: z.enum(["reservation", "asset_request", "transfer"], {
    message: "Must be reservation, asset_request, or transfer",
  }),
  entityId: uuidField,
  notes: optionalString,
});

export const resolveApprovalSchema = z.object({
  action: z.enum(["approve", "reject"], {
    message: "Must be approve or reject",
  }),
  notes: optionalString,
});

// Transfers stay inside the caller's organization. Moving an asset into another
// organization was removed in 0.15.3: it left that organization's data behind.
export const createTransferSchema = z.discriminatedUnion(
  "transferType",
  [
    z.object({
      transferType: z.literal("user"),
      assetId: uuidField,
      toUserId: uuidField,
      reason: optionalString,
    }),
    z.object({
      transferType: z.literal("location"),
      assetId: uuidField,
      toLocationId: uuidField,
      reason: optionalString,
    }),
  ],
  { message: "Must be user or location" },
);

export const createAutomationRuleSchema = z.object({
  name: trimmedString.max(200, "Too long"),
  description: optionalString,
  trigger: z.enum([
    "warranty_expiring",
    "maintenance_due",
    "asset_status_change",
    "license_expiring",
    "stock_low",
  ]),
  conditions: workflowConditionsField.optional(),
  actions: workflowActionsField.optional(),
  isActive: z.boolean().optional(),
});

export const updateAutomationRuleSchema = createAutomationRuleSchema.partial();

/**
 * Field types the admin UI offers (FIELD_TYPES in CustomFieldsAdminTab).
 * Keep both lists in sync.
 */
export const CUSTOM_FIELD_TYPES = [
  "text",
  "number",
  "date",
  "checkbox",
  "select",
  "textarea",
] as const;

const customFieldEntityTypes = getEntitiesWithCustomFields().map((e) => e.key);

/**
 * Select options: the admin UI sends a string array, the column stores text
 * (a JSON array that CustomFieldsSection parses, or a comma-separated list).
 */
const customFieldOptions = z
  .union([
    z.string().max(20_000),
    z.array(z.string().trim().min(1).max(200)).max(200),
  ])
  .transform((value) =>
    typeof value === "string" ? value : JSON.stringify(value),
  )
  .optional()
  .nullable();

export const createCustomFieldDefinitionSchema = z.object({
  name: z.string().trim().min(1, "Required").max(100, "Too long"),
  fieldType: z.enum(CUSTOM_FIELD_TYPES, {
    message: `Must be one of: ${CUSTOM_FIELD_TYPES.join(", ")}`,
  }),
  entityType: z.enum(customFieldEntityTypes, {
    message: `Must be one of: ${customFieldEntityTypes.join(", ")}`,
  }),
  isRequired: z.boolean().optional(),
  displayOrder: z.number().int().min(-1_000_000).max(1_000_000).optional(),
  options: customFieldOptions,
});

export const updateCustomFieldDefinitionSchema =
  createCustomFieldDefinitionSchema
    .partial()
    .extend({ isActive: z.boolean().optional() });

export const toggleCustomFieldDefinitionSchema = z.object({
  isActive: z.boolean(),
});

const guid = z.guid();

/**
 * True for any 8-4-4-4-12 hex identifier, which is what a Postgres uuid column
 * accepts. Use it before putting a client-supplied id into a uuid `in` filter,
 * where a malformed value would otherwise surface as a database error.
 */
export function isGuid(value: unknown): value is string {
  return guid.safeParse(value).success;
}

/**
 * Component fields without create defaults. zod 4's `.partial()` re-applies
 * `.default()`, so the update schema is derived from this default-free base:
 * otherwise renaming a component would reset its stock levels to 0.
 */
const componentFields = z.object({
  customFields: customFieldInput,
  name: trimmedString,
  serialNumber: optionalString,
  categoryId: uuidField,
  totalQuantity: z.number().int().nonnegative("Must be >= 0"),
  purchasePrice: numberValue(z.number().nonnegative("Must be >= 0"))
    .optional()
    .nullable(),
  purchaseDate: optionalDate,
  minQuantity: z.number().int().nonnegative(),
  manufacturerId: optionalUuid,
  supplierId: optionalUuid,
  locationId: optionalUuid,
});

export const createComponentSchema = componentFields.extend({
  totalQuantity: z.number().int().nonnegative("Must be >= 0").default(0),
  minQuantity: z.number().int().nonnegative().default(0),
});

export const updateComponentSchema = componentFields.partial().extend({
  remainingQuantity: z.number().int().nonnegative("Must be >= 0").optional(),
  _expectedVersion: optionalDate,
});

export const componentCheckoutSchema = z.object({
  componentId: uuidField,
  assetId: uuidField,
  quantity: z.number().int().positive("Must be a positive integer").default(1),
  notes: optionalString,
});

export const createComponentCategorySchema = z.object({
  name: trimmedString,
});

export const updateComponentCategorySchema =
  createComponentCategorySchema.partial();

export const assetCheckoutSchema = z
  .object({
    assetId: uuidField,
    checkedOutToType: z
      .enum(["user", "location", "asset"], {
        message: "Must be user, location, or asset",
      })
      .default("user"),
    checkedOutTo: optionalUuid,
    checkedOutToLocationId: optionalUuid,
    checkedOutToAssetId: optionalUuid,
    expectedReturn: optionalIsoDate,
    notes: optionalString,
  })
  .refine(
    (data) => {
      if (data.checkedOutToType === "user") return !!data.checkedOutTo;
      if (data.checkedOutToType === "location")
        return !!data.checkedOutToLocationId;
      if (data.checkedOutToType === "asset") return !!data.checkedOutToAssetId;
      return false;
    },
    { message: "Target ID is required for the selected checkout type" },
  );

export const assetCheckinSchema = z.object({
  checkoutId: uuidField,
  notes: optionalString,
});

export const assignLicenceSeatSchema = z.object({
  licenceId: uuidField,
  userId: uuidField,
  notes: optionalString,
});

export const unassignLicenceSeatSchema = z.object({
  assignmentId: uuidField,
});

export const createEulaTemplateSchema = z.object({
  name: trimmedString,
  content: z.string().min(1, "EULA content is required"),
  version: z.number().int().positive().optional(),
  isActive: z.boolean().optional(),
});

export const updateEulaTemplateSchema = createEulaTemplateSchema.partial();

export const RESERVATION_STATUSES = [
  "pending",
  "approved",
  "rejected",
  "cancelled",
  "completed",
] as const;

const reservationNotes = z.string().max(2000, "Notes too long").nullish();

export const createReservationSchema = z.object({
  assetId: uuidField,
  startDate: z.string().min(1, "Required"),
  endDate: z.string().min(1, "Required"),
  notes: reservationNotes,
});

export const updateReservationSchema = z.object({
  id: uuidField,
  status: z.enum(["approved", "rejected", "cancelled", "completed"], {
    message: "Must be approved, rejected, cancelled, or completed",
  }),
  notes: reservationNotes,
});

export const listReservationsQuerySchema = z.object({
  assetId: uuidField.optional(),
  status: z.enum(RESERVATION_STATUSES).optional(),
  /** Only the caller's own, also for approvers. */
  mine: z.enum(["true", "false"]).optional(),
});

export const bulkCheckoutSchema = z
  .object({
    assetIds: z
      .array(uuidField)
      .min(1, "At least one asset is required")
      .max(100, "At most 100 assets can be checked out at once"),
    checkedOutToType: z.enum(["user", "location", "asset"]).default("user"),
    checkedOutTo: optionalUuid,
    checkedOutToLocationId: optionalUuid,
    checkedOutToAssetId: optionalUuid,
    expectedReturn: optionalIsoDate,
    notes: optionalString,
  })
  .refine(
    (data) => {
      if (data.checkedOutToType === "user") return !!data.checkedOutTo;
      if (data.checkedOutToType === "location")
        return !!data.checkedOutToLocationId;
      if (data.checkedOutToType === "asset") return !!data.checkedOutToAssetId;
      return false;
    },
    { message: "Target ID is required for the selected checkout type" },
  );

export const createKitSchema = z.object({
  name: trimmedString,
  description: optionalString,
  isActive: z.boolean().optional(),
  items: z
    .array(
      z.object({
        entityType: z.enum([
          "asset_category",
          "accessory",
          "licence",
          "component",
        ]),
        entityId: uuidField,
        quantity: z.number().int().positive().default(1),
        isRequired: z.boolean().default(true),
        notes: optionalString,
      }),
    )
    .optional(),
});

export const updateKitSchema = createKitSchema.partial();

export const kitCheckoutSchema = z.object({
  userId: uuidField,
  notes: optionalString,
});

/** Default-free base for the update schema, see `componentFields`. */
const auditCampaignFields = z.object({
  name: trimmedString,
  description: optionalString,
  dueDate: optionalDate,
  scopeType: z.enum(["all", "location", "category"]),
  scopeId: optionalUuid,
  auditorIds: z.array(uuidField).optional(),
});

export const createAuditCampaignSchema = auditCampaignFields.extend({
  scopeType: z.enum(["all", "location", "category"]).default("all"),
});

export const updateAuditCampaignSchema = auditCampaignFields.partial();

export const auditScanSchema = z.object({
  assetId: uuidField,
  locationId: optionalUuid,
  status: z.enum(["found", "missing", "moved"]).default("found"),
  notes: optionalString,
});

/** Fields of POST /api/requests that need more than a presence check. */
export const createItemRequestSchema = z
  .object({
    entityType: z.enum(["asset", "accessory", "consumable", "licence"], {
      message: "Invalid entity type",
    }),
    entityId: uuidField,
    // Only "return_pending" has a meaning; any other text creates a request.
    status: z.string().optional(),
    quantity: z.number().int().positive().max(1_000_000).optional(),
    startDate: parseableDate.optional().nullable(),
    endDate: parseableDate.optional().nullable(),
    notes: z.string().max(5000).optional().nullable(),
  })
  .refine(
    (data) =>
      !data.startDate ||
      !data.endDate ||
      Date.parse(data.endDate) >= Date.parse(data.startDate),
    { message: "endDate must not be before startDate", path: ["endDate"] },
  );

/** Statuses an item request can be moved to through PUT /api/requests. */
export const ITEM_REQUEST_TARGET_STATUSES = [
  "approved",
  "rejected",
  "cancelled",
  "returned",
] as const;

export const updateItemRequestSchema = z.object({
  id: z.string().min(1, "Required"),
  status: z.enum(ITEM_REQUEST_TARGET_STATUSES, {
    message: `Must be one of: ${ITEM_REQUEST_TARGET_STATUSES.join(", ")}`,
  }),
  notes: z.string().max(5000).nullable().optional(),
  _expectedVersion: z.string().optional(),
});

// An unset reference arrives as "" or null from a form.
const templateReference = z
  .union([z.guid(), z.literal("")])
  .transform((value) => value || null)
  .nullable()
  .optional();

export const assetTemplateSchema = z.object({
  name: z.string().optional(),
  description: z.string().nullable().optional(),
  assetcategorytypeid: templateReference,
  manufacturerid: templateReference,
  modelid: templateReference,
  statustypeid: templateReference,
  locationid: templateReference,
  supplierid: templateReference,
  defaultSpecs: z.string().nullable().optional(),
  defaultNotes: z.string().nullable().optional(),
  isActive: z.boolean().optional(),
});

export const idSchema = z.object({ id: uuidSchema });

export const updateAssetTemplateSchema = assetTemplateSchema.extend(
  idSchema.shape,
);

// The column is Decimal(5, 2).
const labelDimension = z
  .union([
    z.number(),
    z
      .string()
      .regex(/^\d*(\.\d+)?$/)
      .transform(Number),
  ])
  .pipe(z.number().min(0).max(999.99));

const labelFields = z.union([z.string(), z.array(z.string())]);

export const createLabelTemplateSchema = z.object({
  name: z.string().max(100).nullable().optional(),
  width: labelDimension.nullable().optional(),
  height: labelDimension.nullable().optional(),
  layout: z.string().nullable().optional(),
  includeQR: z.boolean().nullable().optional(),
  includeLogo: z.boolean().nullable().optional(),
  fields: labelFields.nullable().optional(),
  isDefault: z.boolean().nullable().optional(),
});

export const updateLabelTemplateSchema = z.object({
  name: z.string().max(100).optional(),
  width: labelDimension.optional(),
  height: labelDimension.optional(),
  layout: z.string().optional(),
  includeQR: z.boolean().optional(),
  includeLogo: z.boolean().optional(),
  fields: labelFields.optional(),
  isDefault: z.boolean().optional(),
});

const nullableString = z.string().nullable().optional();

export const emailSettingsSchema = z.object({
  provider: nullableString,
  apiKey: nullableString,
  fromEmail: nullableString,
  fromName: nullableString,
  domain: nullableString,
  region: nullableString,
  accessKeyId: nullableString,
  secretAccessKey: nullableString,
});

export const freshdeskSettingsSchema = z.object({
  domain: nullableString,
  apiKey: nullableString,
});

export const storageSettingsSchema = z.object({
  endpoint: nullableString,
  bucket: nullableString,
  region: nullableString,
  accessKey: nullableString,
  secretKey: nullableString,
});

const permissionFlags = {
  isadmin: z.boolean().nullable().optional(),
  canrequest: z.boolean().nullable().optional(),
};

// The settings UI nests the flags under `updates`; flat bodies still work.
export const bulkPermissionsSchema = z.object({
  userIds: z.array(uuidSchema).min(1),
  updates: z.object(permissionFlags).nullable().optional(),
  ...permissionFlags,
});

export const userRoleSchema = z.object({ roleId: uuidSchema });

export const statusTransitionSchema = z.object({
  fromStatusId: uuidSchema,
  toStatusId: uuidSchema,
  requiredRole: z.string().max(50).nullable().optional(),
  notifyOnTransition: z.boolean().nullable().optional(),
});

export const rateLimitResetSchema = z.object({ key: z.string().min(1) });

export const accessoryIdSchema = z.object({ accessoryId: uuidSchema });

export const accessoryTargetSchema = z.object({
  accessorieid: uuidSchema,
  _expectedVersion: optionalDate,
});

export const assetIdSchema = z.object({ assetId: uuidSchema });

export const assetIdListSchema = z.object({
  assetIds: z.array(uuidSchema).min(1),
});

export const updateAssetStatusSchema = z.object({
  assetId: uuidSchema,
  statusTypeId: z
    .union([uuidSchema, z.literal("")])
    .nullable()
    .optional(),
  statusName: nullableString,
  comment: z
    .string()
    .max(1000, "The comment can have at most 1000 characters")
    .nullable()
    .optional(),
  _expectedVersion: optionalDate,
});

export const entityIdSchema = z.object({ entityId: uuidSchema });

export const primaryAttachmentSchema = z.object({ isPrimary: z.boolean() });

// Decimal(10, 2) columns. A number may arrive as a string.
const amount = z
  .union([
    z.number(),
    z
      .string()
      .regex(/^\d+(\.\d+)?$/)
      .transform(Number),
  ])
  .pipe(z.number().nonnegative("Must be >= 0").max(99_999_999.99));

const maintenanceFields = z.object({
  title: z.string().min(1, "Required").max(255),
  assetId: uuidField,
  frequency: z.enum(["daily", "weekly", "monthly", "quarterly", "annually"], {
    message:
      "Invalid frequency. Must be one of: daily, weekly, monthly, quarterly, annually",
  }),
  nextDueDate: parseableDate,
  description: z.string().nullable().optional(),
  assignedTo: z
    .union([uuidSchema, z.literal("")])
    .nullable()
    .optional(),
  estimatedCost: amount.nullable().optional(),
});

export const createMaintenanceSchema = maintenanceFields.extend({
  isActive: z.boolean().nullable().optional(),
});

export const updateMaintenanceSchema = maintenanceFields
  .partial()
  .extend({ isActive: z.boolean().optional() });

export const completeMaintenanceSchema = z.object({
  notes: z.string().nullable().optional(),
  actualCost: amount.nullable().optional(),
});

// Some identity providers send booleans as "True" and "False".
const scimBoolean = z.union([
  z.boolean(),
  z
    .string()
    .regex(/^(true|false)$/i)
    .transform((value) => value.toLowerCase() === "true"),
]);

const scimText = dbText.nullable().optional();
// The column is VarChar(255).
const scimExternalId = dbText.max(255).nullable().optional();
const scimEmails = z
  .array(z.object({ value: scimText }))
  .nullable()
  .optional();

const scimUserFields = z.object({
  userName: scimText,
  externalId: scimExternalId,
  name: z
    .object({ givenName: scimText, familyName: scimText })
    .nullable()
    .optional(),
  // The routes pick the first address and check there who may have it.
  emails: scimEmails,
});

export const scimCreateUserSchema = scimUserFields.extend({
  userName: dbText.min(1),
  active: scimBoolean.nullable().optional(),
});

export const scimReplaceUserSchema = scimUserFields.extend({
  active: scimBoolean.nullable().optional(),
});

/** One entry of a SCIM PatchOp (RFC 7644 section 3.5.2). */
const scimOperation = z
  .object({
    op: z.string().optional(),
    path: z.string().nullish(),
    value: z.unknown().optional(),
  })
  // Without a path the value is an object holding the attributes to set.
  .refine(
    ({ path, value }) =>
      !!path ||
      (typeof value === "object" && value !== null && !Array.isArray(value)),
    { path: ["value"] },
  );

export const scimPatchSchema = z.object({
  Operations: z.array(scimOperation).nullish(),
  operations: z.array(scimOperation).nullish(),
});

/** The user columns a SCIM PATCH collects from its operations. */
export const scimPatchFieldsSchema = z.object({
  firstname: dbText.optional(),
  lastname: dbText.optional(),
  username: dbText.optional(),
  email: scimText,
  externalId: scimExternalId,
  isActive: scimBoolean.optional(),
});

export const createSavedFilterSchema = z.object({
  name: z.string().min(1, "Required").max(100, "Too long"),
  entity: z.string().min(1, "Required").max(50, "Too long"),
  // Stored as text: a string is kept, anything structured is serialized.
  filters: z.union([
    z.string().min(1, "Required"),
    z.record(z.string(), z.unknown()),
    z.array(z.unknown()),
  ]),
  isDefault: z.boolean().nullable().optional(),
  isGlobal: z.boolean().nullable().optional(),
});

export const updateSavedFilterSchema = createSavedFilterSchema
  .omit({ entity: true })
  .partial()
  .extend({
    isDefault: z.boolean().optional(),
    isGlobal: z.boolean().optional(),
  });

export const customFieldValuesSchema = z.object({
  entityId: uuidField,
  entityType: z.enum(
    ["asset", "accessory", "consumable", "licence", "component"],
    { message: "Invalid entity type" },
  ),
  values: z.record(z.string(), z.string().nullable(), {
    message: "values must be an object keyed by field id",
  }),
});

export const dashboardWidgetsSchema = z.object({
  widgets: z.array(
    z.object({
      // A UUID, or "default-<n>" for a widget that has no row yet.
      id: z.string(),
      position: z.number().int().nonnegative().max(MAX_INT),
      visible: z.boolean(),
    }),
  ),
});

export const accessoryAssignmentSchema = z.object({
  userId: uuidSchema,
  accessorieId: uuidSchema,
});

export const assetAssignmentSchema = z.object({
  userId: uuidSchema,
  assetId: uuidSchema,
});

/** The keys of PUT /api/user that are used before the profile schema runs. */
export const userUpdateTargetSchema = z.looseObject({
  // Lower case, as the database returns it: it is compared with the caller's id.
  userid: uuidSchema.transform((id) => id.toLowerCase()),
  password: optionalString,
  _expectedVersion: optionalDate,
});

const notificationDays = z.number().int().nonnegative().max(MAX_INT);

export const notificationPreferencesSchema = z
  .object({
    emailAssignments: z.boolean(),
    emailUnassignments: z.boolean(),
    emailLicenseExpiry: z.boolean(),
    emailMaintenanceDue: z.boolean(),
    emailLowStock: z.boolean(),
    licenseExpiryDays: notificationDays,
    maintenanceReminderDays: notificationDays,
    lowStockThreshold: notificationDays,
  })
  .partial();

// The maximum lengths are those of the columns.
export const userPreferencesSchema = z
  .object({
    theme: z.string().max(20),
    locale: z.string().max(10),
    timezone: z.string().max(50),
    currency: z.string().max(10),
    dateFormat: z.string().max(20),
    numberFormat: z.string().max(20),
    pageSize: z.number().int().positive().max(MAX_INT),
    onboardingCompleted: z.boolean(),
    dashboardLayout: z.union([
      z.array(z.json()),
      z.record(z.string(), z.json()),
    ]),
    helpDismissed: z.array(z.string()),
  })
  .partial();

const ticketPriority = z
  .union([
    z.enum(TICKET_PRIORITIES.map((priority) => priority.value)),
    z.literal(""),
  ])
  .nullish();

export const createTicketSchema = z.object({
  title: z.string().min(1, "Required").max(255),
  description: z.string().nullish(),
  priority: ticketPriority,
});

export const updateTicketSchema = z.object({
  status: z
    .union([
      z.enum(TICKET_STATUSES.map((status) => status.value)),
      z.literal(""),
    ])
    .nullish(),
  priority: ticketPriority,
  // null unassigns.
  assignedTo: uuidSchema.nullable().optional(),
});

export const ticketCommentSchema = z.object({
  comment: z.string().min(1, "Required"),
});

export const updateInvitationSchema = z.object({
  id: uuidSchema,
  status: z.enum(["cancelled", "revoked"]),
});

// Which fields are required depends on whether the invited account exists.
export const acceptInvitationSchema = z.object({
  firstname: dbText
    .max(100, "First name must be 100 characters or less")
    .nullish(),
  lastname: dbText
    .max(100, "Last name must be 100 characters or less")
    .nullish(),
  password: z
    .string()
    .max(128, "Password must be 128 characters or less")
    .nullish(),
});

export const emailTestSchema = z.object({ email: z.string().nullish() });

export const integrationTestSchema = z.object({
  type: z.unknown().optional(),
  // The route checks the address itself.
  webhookUrl: z.unknown().optional(),
  channel: z.string().nullish(),
});

/**
 * The JSON body of a request that may come without one. Text that is not JSON
 * throws, and apiErrorResponse answers that with 400.
 */
export async function readOptionalJson(req: Request): Promise<unknown> {
  const text = await req.text();
  return text.trim() ? JSON.parse(text) : {};
}

// The messages of the schemas below are sent to the client as they are.
const NAME_MESSAGE = "Name is required";
const SCOPES_MESSAGE = "At least one scope is required";

export const createApiKeySchema = z.object({
  name: z
    .string(NAME_MESSAGE)
    .max(100, "Name must be 100 characters or less")
    .refine((value) => value.trim() !== "", NAME_MESSAGE),
  scopes: z
    .array(
      z.string({
        error: (issue) => `Invalid scopes: ${String(issue.input)}`,
      }),
      SCOPES_MESSAGE,
    )
    .min(1, SCOPES_MESSAGE),
  // The form sends the date of its date input, or leaves the key out.
  expiresAt: z
    .union(
      [
        z.iso.date(),
        z.iso.datetime({ offset: true, local: true }),
        z.literal(""),
      ],
      "expiresAt must be a valid future date",
    )
    .nullish(),
});

export const approvePurchaseSchema = z.object({
  notes: z.string("Notes must be text").nullish(),
});

const REASON_MESSAGE = "Rejection reason is required";

export const rejectPurchaseSchema = z.object({
  reason: z
    .string({
      error: (issue) =>
        issue.input == null ? REASON_MESSAGE : "Rejection reason must be text",
    })
    .min(1, REASON_MESSAGE),
});

const EMAIL_MESSAGE = "Email is required";

export const createInvitationSchema = z.object({
  email: z.string(EMAIL_MESSAGE).min(1, EMAIL_MESSAGE),
  roleId: z.guid("Role not found in your organization").nullish(),
});

const RESET_MESSAGE = "Token, email, and password are required";

export const resetPasswordSchema = z.object({
  token: z.string(RESET_MESSAGE).min(1, RESET_MESSAGE),
  email: dbText.min(1, RESET_MESSAGE),
  password: z
    .string(RESET_MESSAGE)
    .min(1, RESET_MESSAGE)
    .min(MIN_PASSWORD_LENGTH, MIN_PASSWORD_MESSAGE),
});

const flag = (name: string) =>
  z.boolean(`${name} must be true or false`).optional();

export const userPermissionsSchema = z.object({
  isadmin: flag("isadmin"),
  canrequest: flag("canrequest"),
});

/** The domain becomes part of https://<domain>.freshdesk.com. */
export const FRESHDESK_DOMAIN = /^[a-z0-9-]{1,63}$/i;

// CSV import: field name → column index; -1 marks a field without a column.
export const importColumnMappingSchema = z.record(
  z.string().min(1).max(100),
  z.number().int().min(-1).max(1000),
);

// CSV import: the references the user chose for rows the file names none for.
export const importDefaultsSchema = z.strictObject({
  manufacturerid: z.guid().optional(),
  supplierid: z.guid().optional(),
  statustypeid: z.guid().optional(),
  locationid: z.guid().optional(),
  modelid: z.guid().optional(),
  accessoriecategorytypeid: z.guid().optional(),
  consumablecategorytypeid: z.guid().optional(),
  licencecategorytypeid: z.guid().optional(),
});

/** POST /api/admin/gdpr/anonymize/[userId] */
export const anonymizeUserSchema = z.object({
  confirmHoldings: z.boolean().optional(),
});
