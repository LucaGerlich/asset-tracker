import { z } from "zod";
import { NextResponse } from "next/server";
import { getEntitiesWithCustomFields } from "@/lib/entity-registry";
import { usernameSchema } from "@/lib/username";
import {
  workflowActionsField,
  workflowConditionsField,
} from "@/lib/workflow-rule-schema";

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

const uuidField = z.string().uuid("Must be a valid UUID");
const optionalUuid = z
  .string()
  .uuid("Must be a valid UUID")
  .optional()
  .nullable();
const trimmedString = z.string().trim().min(1, "Required");
const optionalString = z.string().trim().optional().nullable();
/** An ISO date or date-time; an empty form field means no date. */
const optionalDate = z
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
    if (!optionalDate.safeParse(values[field]).success) {
      return `${label} must be a date in the format YYYY-MM-DD`;
    }
  }
  return null;
}

export const loginSchema = z.object({
  username: z
    .string()
    .min(3, "Username must be at least 3 characters")
    .max(50, "Username too long"),
  password: z.string().min(1, "Password is required"),
});

export const createUserSchema = z.object({
  username: usernameSchema,
  email: z.string().email().nullable().optional(),
  firstname: z.string().min(1).max(100),
  lastname: z.string().min(1).max(100),
  password: z
    .string()
    .min(12, "Password must be at least 12 characters")
    .max(128)
    .optional(),
  isadmin: z.boolean().default(false),
  canrequest: z.boolean().default(false),
  lan: z.string().max(50).nullable().optional(),
  passwordMode: z.enum(["generate", "manual", "invite"]).default("manual"),
  accessExpiresAt: z.string().datetime({ offset: true }).optional().nullable(),
});

export const updateUserSchema = z.object({
  username: usernameSchema.optional(),
  email: z.string().email().optional().nullable(),
  firstname: z.string().min(1).max(100).optional(),
  lastname: z.string().min(1).max(100).optional(),
  password: z
    .string()
    .min(12, "Password must be at least 12 characters")
    .max(128)
    .optional(),
  isadmin: z.boolean().optional(),
  canrequest: z.boolean().optional(),
  // Admin only: the route's non-admin schema omits it.
  isActive: z.boolean().optional(),
  lan: z.string().max(50).optional().nullable(),
  departmentId: z.string().uuid().optional().nullable(),
  accessExpiresAt: z.string().datetime({ offset: true }).optional().nullable(),
});

export const createReportScheduleSchema = z.object({
  reportType: z.enum(["summary", "depreciation", "warranty", "tco"]),
  frequency: z.enum(["daily", "weekly", "monthly"]),
  format: z.enum(["csv", "xlsx"]),
});

export const updateDepreciationSettingsSchema = z.object({
  method: z.enum(["straight_line", "declining_balance", "sum_of_years"]),
  usefulLifeYears: z.number().int().min(1).max(100),
  salvagePercent: z.number().min(0).max(100),
});

export const deleteAssetCategoryTypeSchema = z.object({
  assetcategorytypeid: z.string().uuid(),
});

export const deleteAccessoryCategoryTypeSchema = z.object({
  accessoriecategorytypeid: z.string().uuid(),
});

export const deleteConsumableCategoryTypeSchema = z.object({
  consumablecategorytypeid: z.string().uuid(),
});

export const deleteLicenceCategoryTypeSchema = z.object({
  licencecategorytypeid: z.string().uuid(),
});

export const updateReportScheduleSchema = z.object({
  id: z.string().uuid(),
  isActive: z.boolean().optional(),
  frequency: createReportScheduleSchema.shape.frequency.optional(),
  format: createReportScheduleSchema.shape.format.optional(),
});

export const createAssetSchema = z.object({
  assetname: trimmedString.max(255),
  assettag: trimmedString.max(50),
  serialnumber: trimmedString.max(100),
  modelid: optionalUuid,
  specs: optionalString,
  notes: optionalString,
  purchaseprice: z.coerce
    .number()
    .nonnegative("Must be >= 0")
    .optional()
    .nullable(),
  purchasedate: optionalDate,
  mobile: z.boolean().optional().nullable(),
  requestable: z.boolean().optional().nullable(),
  assetcategorytypeid: optionalUuid,
  statustypeid: optionalUuid,
  supplierid: optionalUuid,
  locationid: optionalUuid,
  manufacturerid: optionalUuid,
  warrantyMonths: z.coerce.number().int().nonnegative().optional().nullable(),
  warrantyExpires: optionalDate,
});

export const updateAssetSchema = z.object({
  assetid: uuidField,
  assetname: trimmedString.max(255).optional(),
  assettag: trimmedString.max(50).optional(),
  serialnumber: trimmedString.max(100).optional(),
  modelid: optionalUuid,
  specs: optionalString,
  notes: optionalString,
  purchaseprice: z.coerce.number().nonnegative().optional().nullable(),
  purchasedate: optionalDate,
  mobile: z.boolean().optional().nullable(),
  requestable: z.boolean().optional().nullable(),
  assetcategorytypeid: optionalUuid,
  statustypeid: optionalUuid,
  supplierid: optionalUuid,
  locationid: optionalUuid,
  manufacturerid: optionalUuid,
  warrantyMonths: z.coerce.number().int().nonnegative().optional().nullable(),
  warrantyExpires: optionalDate,
});

export const createAccessorySchema = z.object({
  accessoriename: z.string().min(1).max(255),
  accessorietag: z.string().min(1).max(50),
  purchaseprice: z.coerce.number().nonnegative().nullable().optional(),
  purchasedate: z.string().nullable().optional(),
  requestable: z.boolean().nullable().optional(),
  manufacturerid: z.string().uuid(),
  statustypeid: z.string().uuid(),
  accessoriecategorytypeid: z.string().uuid(),
  locationid: z.string().uuid(),
  supplierid: z.string().uuid(),
  modelid: z.string().uuid(),
});

export const updateAccessorySchema = createAccessorySchema.partial();

const SEAT_COUNT_MESSAGE = "Seat count must be a whole number of 1 or more";

export const createLicenseSchema = z.object({
  licencekey: z.string().max(255).nullable().optional(),
  licenceduserid: z.string().uuid().nullable().optional(),
  licensedtoemail: z.string().email().nullable().optional(),
  // An empty form field clears the price instead of becoming 0.
  purchaseprice: z
    .preprocess(
      (value) => (value === "" ? null : value),
      z.coerce.number().nonnegative().nullable(),
    )
    .optional(),
  seatCount: z
    .number({ error: SEAT_COUNT_MESSAGE })
    .int(SEAT_COUNT_MESSAGE)
    .min(1, SEAT_COUNT_MESSAGE)
    .optional(),
  purchasedate: z.string().nullable().optional(),
  expirationdate: z.string().nullable().optional(),
  notes: z.string().nullable().optional(),
  requestable: z.boolean().nullable().optional(),
  licencecategorytypeid: z.string().uuid(),
  manufacturerid: z.string().uuid(),
  supplierid: z.string().uuid(),
});

export const updateLicenseSchema = createLicenseSchema.partial();

export const createConsumableSchema = z.object({
  consumablename: z.string().min(1).max(255),
  consumablecategorytypeid: z.string().uuid(),
  manufacturerid: z.string().uuid(),
  supplierid: z.string().uuid(),
  purchaseprice: z.coerce.number().nonnegative().nullable().optional(),
  purchasedate: z.string().nullable().optional(),
  minQuantity: z.number().int().nonnegative().nullable().optional(),
  quantity: z.number().int().nonnegative().nullable().optional(),
});

export const updateConsumableSchema = createConsumableSchema.partial().extend({
  // The columns are not nullable; creating without a value means 0.
  quantity: z.number().int().nonnegative().optional(),
  minQuantity: z.number().int().nonnegative().optional(),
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
  parentId: z.string().uuid().nullable().optional(),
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
});

export const updateStatusTypeSchema = createStatusTypeSchema.partial();

export const uuidSchema = z.string().uuid();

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
  name: trimmedString,
  serialNumber: optionalString,
  categoryId: uuidField,
  totalQuantity: z.number().int().nonnegative("Must be >= 0"),
  purchasePrice: z.coerce
    .number()
    .nonnegative("Must be >= 0")
    .optional()
    .nullable(),
  purchaseDate: z.string().optional().nullable(),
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
    expectedReturn: optionalDate,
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
    expectedReturn: optionalDate,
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
  kitId: uuidField,
  userId: uuidField,
  notes: optionalString,
});

/** Default-free base for the update schema, see `componentFields`. */
const auditCampaignFields = z.object({
  name: trimmedString,
  description: optionalString,
  dueDate: z.string().optional().nullable(),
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

const parseableDate = z
  .string()
  .refine((value) => !Number.isNaN(Date.parse(value)), "Must be a valid date");

/** Fields of POST /api/requests that need more than a presence check. */
export const createItemRequestSchema = z
  .object({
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
