/**
 * Where the database holds data about a person. The data export and the erasure
 * both work from this list, and a test compares it with prisma/schema.prisma, so
 * that a new table or column cannot be forgotten.
 *
 * Both stay inside one organization. Rows without one (queued mails without a
 * user and organization, audit entries without a user, deliveries of global
 * webhooks and sync logs without an organization) belong to the platform, not to
 * a tenant: they are neither searched nor changed. The daily retention job
 * deletes them instead (see gdpr-retention.ts). Audit entries about the person
 * are still found through the entity "user" and the person's id.
 */
import { auditScope } from "@/lib/audit-scope";
import { isSensitiveKey, REDACTED } from "@/lib/audit-log";

type Where = Record<string, unknown>;

export interface PersonalTableScope {
  organizationId: string;
  /** The person. */
  userId: string;
}

export interface PersonalTable {
  /** Model name in prisma/schema.prisma. */
  model: string;
  /** Key of the rows in the export. */
  key: string;
  /** Primary key, when it is not `id`. */
  id?: string;
  /** Columns holding the id of a user. */
  refs?: string[];
  /** Columns holding an e-mail address. */
  emails?: string[];
  /** Free text or JSON that can name a person. */
  text?: string[];
  /** The text columns that are JSON values or lists, not strings. */
  json?: string[];
  /** Table name in the database, needed to search JSON columns. */
  dbName?: string;
  /** The free text names people by their username too. */
  usernames?: boolean;
  /** Personal columns that are neither: network address, device, signature. */
  personal?: string[];
  /**
   * Columns that never leave the database in an export. Those also listed as
   * text are still cleared of the person by the erasure.
   */
  secret?: string[];
  /** How a column is rewritten before it is exported. */
  exportAs?: Record<string, (value: unknown) => unknown>;
  /** Related names added to exported rows. */
  include?: Where;
  /** Rows of the organization, searched for the name and the address. */
  scope: (scope: PersonalTableScope) => Where;
}

const byOrganization = ({ organizationId }: PersonalTableScope) => ({
  organizationId,
});
const through =
  (relation: string) =>
  ({ organizationId }: PersonalTableScope) => ({
    [relation]: { organizationId },
  });

const assetName = {
  select: { assetid: true, assetname: true, assettag: true },
};

/** Audit details can quote a link or a key that signs somebody in. */
function withoutLinksAndKeys(details: unknown): unknown {
  if (typeof details !== "string") return details;
  try {
    return JSON.stringify(JSON.parse(details), (key, value: unknown) =>
      key === "url" || isSensitiveKey(key) ? REDACTED : value,
    );
  } catch {
    return details;
  }
}

const attachment = (
  model: string,
  key: string,
  parent: string,
): PersonalTable => ({
  model,
  key,
  refs: ["uploadedBy"],
  text: ["originalName"],
  scope: through(parent),
});

export const PERSONAL_TABLES: PersonalTable[] = [
  {
    model: "user",
    key: "account",
    id: "userid",
    refs: ["userid"],
    emails: ["email"],
    // Other users' own names are theirs, so no column is searched as text.
    personal: [
      "firstname",
      "lastname",
      "username",
      "lan",
      "image",
      "externalId",
      "ldapDN",
      "scimProviderId",
    ],
    secret: ["password"],
    scope: byOrganization,
  },
  {
    model: "accounts",
    key: "signInMethods",
    refs: ["userId"],
    personal: ["accountId"],
    secret: ["password", "accessToken", "refreshToken", "idToken"],
    scope: through("user"),
  },
  {
    model: "sessions",
    key: "sessions",
    refs: ["userId"],
    personal: ["ipAddress", "userAgent", "deviceName"],
    secret: ["token"],
    scope: through("user"),
  },
  {
    model: "twoFactor",
    key: "twoFactor",
    refs: ["userId"],
    secret: ["secret", "backupCodes"],
    scope: through("user"),
  },
  {
    model: "ApiKey",
    key: "apiKeys",
    refs: ["userId"],
    text: ["name"],
    secret: ["keyHash", "keyPrefix"],
    scope: through("user"),
  },
  {
    model: "UserRole",
    key: "roles",
    refs: ["userId", "grantedBy"],
    include: { role: { select: { name: true } } },
    scope: through("user"),
  },
  {
    model: "user_preferences",
    key: "userPreferences",
    refs: ["userId"],
    scope: through("user"),
  },
  {
    model: "notification_preferences",
    key: "notificationPreferences",
    refs: ["userId"],
    scope: through("user"),
  },
  {
    model: "saved_filters",
    key: "savedFilters",
    refs: ["userId"],
    text: ["name", "filters"],
    scope: through("user"),
  },
  {
    model: "DashboardWidget",
    key: "dashboardWidgets",
    refs: ["userId"],
    text: ["config"],
    json: ["config"],
    dbName: "dashboard_widgets",
    scope: through("user"),
  },
  {
    model: "ReportSchedule",
    key: "reportSchedules",
    refs: ["userId"],
    // Without an organization: set up before the account joined it.
    scope: ({ organizationId }) => ({
      OR: [
        { organizationId },
        { organizationId: null, user: { organizationId } },
      ],
    }),
  },
  {
    model: "userAssets",
    key: "userAssets",
    id: "userassetsid",
    refs: ["userid"],
    include: { asset: assetName },
    scope: through("asset"),
  },
  {
    model: "userAccessoires",
    key: "accessories",
    id: "useraccessoiresid",
    refs: ["userid"],
    include: { accessories: { select: { accessoriename: true } } },
    scope: through("accessories"),
  },
  {
    model: "userHistory",
    key: "userHistory",
    id: "historyid",
    refs: ["userid"],
    scope: through("user"),
  },
  {
    model: "AssetCheckout",
    key: "assetCheckouts",
    refs: ["checkedOutTo", "checkedOutBy"],
    text: ["notes"],
    include: { asset: assetName },
    scope: through("asset"),
  },
  {
    model: "AssetReservation",
    key: "assetReservations",
    refs: ["userId", "approvedBy"],
    text: ["notes"],
    include: { asset: assetName },
    scope: through("asset"),
  },
  {
    model: "AssetTransfer",
    key: "assetTransfers",
    refs: ["fromUserId", "toUserId", "transferredBy"],
    text: ["reason"],
    scope: through("asset"),
  },
  {
    model: "ItemRequest",
    key: "itemRequests",
    refs: ["userId", "approvedBy"],
    text: ["notes"],
    scope: through("user"),
  },
  {
    model: "ApprovalRequest",
    key: "approvalRequests",
    refs: ["requesterId", "approverId"],
    text: ["notes"],
    scope: through("requester"),
  },
  {
    model: "consumable_checkouts",
    key: "consumableCheckouts",
    refs: ["userId"],
    text: ["notes"],
    include: { consumable: { select: { consumablename: true } } },
    scope: through("consumable"),
  },
  {
    model: "ComponentCheckout",
    key: "componentCheckouts",
    refs: ["checkedOutBy"],
    text: ["notes"],
    scope: through("component"),
  },
  {
    model: "LicenceSeatAssignment",
    key: "licenceSeats",
    refs: ["userId", "assignedBy"],
    text: ["notes"],
    scope: through("licence"),
  },
  {
    model: "licence",
    key: "licences",
    id: "licenceid",
    refs: ["licenceduserid"],
    emails: ["licensedtoemail"],
    text: ["notes"],
    secret: ["licencekey", "licencekeyHash"],
    scope: byOrganization,
  },
  {
    model: "EulaAcceptance",
    key: "eulaAcceptances",
    refs: ["userId"],
    personal: ["signatureData", "ipAddress", "userAgent"],
    scope: through("user"),
  },
  {
    model: "tickets",
    key: "tickets",
    refs: ["createdBy", "assignedTo"],
    text: ["title", "description"],
    scope: through("user_tickets_createdByTouser"),
  },
  {
    model: "ticket_comments",
    key: "ticketComments",
    refs: ["userId"],
    text: ["comment"],
    scope: through("user"),
  },
  {
    model: "notification_queue",
    key: "notifications",
    refs: ["userId"],
    emails: ["recipient"],
    text: ["subject", "body", "lastError"],
    // Mails can carry links that set a password or accept an invitation.
    secret: ["body", "lastError"],
    scope: ({ organizationId }) => ({
      OR: [{ user: { organizationId } }, { userId: null, organizationId }],
    }),
  },
  {
    model: "TeamInvitation",
    key: "invitations",
    refs: ["invitedBy"],
    emails: ["email"],
    secret: ["token"],
    scope: byOrganization,
  },
  {
    model: "audit_logs",
    key: "auditLogs",
    refs: ["userId", "entityId"],
    text: ["details"],
    personal: ["ipAddress", "userAgent"],
    scope: ({ organizationId, userId }) => ({
      OR: [auditScope(organizationId), { entity: "user", entityId: userId }],
    }),
    exportAs: { details: withoutLinksAndKeys },
  },
  {
    model: "ImportJob",
    key: "importJobs",
    refs: ["userId"],
    text: ["fileName", "errors"],
    json: ["errors"],
    dbName: "import_jobs",
    scope: through("user"),
  },
  {
    model: "AuditCampaign",
    key: "auditCampaigns",
    refs: ["createdBy"],
    text: ["name", "description"],
    scope: byOrganization,
  },
  {
    model: "AuditCampaignAuditor",
    key: "auditAssignments",
    refs: ["userId"],
    scope: through("campaign"),
  },
  {
    model: "AuditEntry",
    key: "auditEntries",
    refs: ["auditedBy"],
    text: ["assetName", "assetTag", "notes"],
    scope: through("campaign"),
  },
  {
    model: "AssetEvent",
    key: "pendingAssetEvents",
    refs: ["userId"],
    scope: byOrganization,
  },
  {
    model: "AutomationRule",
    key: "automationRules",
    refs: ["createdBy"],
    text: ["name", "description", "conditions", "actions", "lastError"],
    scope: byOrganization,
  },
  {
    model: "AssetTemplate",
    key: "assetTemplates",
    refs: ["createdBy"],
    text: ["name", "description", "defaultSpecs", "defaultNotes"],
    scope: byOrganization,
  },
  {
    model: "ScimToken",
    key: "scimTokens",
    refs: ["createdBy"],
    text: ["description"],
    secret: ["token"],
    scope: byOrganization,
  },
  {
    model: "PurchaseRequest",
    key: "purchaseRequests",
    refs: ["requesterId", "approvedBy"],
    text: ["title", "description", "notes"],
    scope: byOrganization,
  },
  {
    model: "PurchaseRequestItem",
    key: "purchaseRequestItems",
    text: ["description", "notes"],
    scope: through("purchaseRequest"),
  },
  {
    model: "PurchaseOrder",
    key: "purchaseOrders",
    text: ["notes"],
    scope: byOrganization,
  },
  {
    model: "GoodsReceipt",
    key: "goodsReceipts",
    refs: ["receivedBy"],
    text: ["notes", "items"],
    json: ["items"],
    dbName: "goods_receipts",
    scope: through("purchaseOrder"),
  },
  {
    model: "maintenance_schedules",
    key: "maintenanceSchedules",
    refs: ["assignedTo"],
    text: ["title", "description"],
    scope: through("asset"),
  },
  {
    model: "maintenance_logs",
    key: "maintenanceLogs",
    refs: ["completedBy"],
    text: ["notes"],
    scope: ({ organizationId }) => ({
      maintenance_schedules: { asset: { organizationId } },
    }),
  },
  attachment("asset_attachments", "assetAttachments", "asset"),
  attachment("accessory_attachments", "accessoryAttachments", "accessory"),
  attachment("consumable_attachments", "consumableAttachments", "consumable"),
  attachment("component_attachments", "componentAttachments", "component"),
  {
    model: "asset",
    key: "assets",
    id: "assetid",
    text: ["assetname", "specs", "notes"],
    scope: byOrganization,
  },
  {
    model: "accessories",
    key: "accessoryRecords",
    id: "accessorieid",
    text: ["accessoriename", "accessorietag"],
    scope: byOrganization,
  },
  {
    model: "consumable",
    key: "consumables",
    id: "consumableid",
    text: ["consumablename"],
    scope: byOrganization,
  },
  {
    model: "Component",
    key: "components",
    text: ["name"],
    scope: byOrganization,
  },
  {
    model: "Kit",
    key: "kits",
    text: ["name", "description"],
    scope: byOrganization,
  },
  {
    model: "KitItem",
    key: "kitItems",
    text: ["notes"],
    scope: through("kit"),
  },
  {
    model: "location",
    key: "locations",
    id: "locationid",
    text: ["locationname"],
    scope: byOrganization,
  },
  {
    model: "supplier",
    key: "supplierContacts",
    id: "supplierid",
    emails: ["email"],
    text: ["suppliername"],
    personal: ["firstname", "lastname", "salutation", "phonenumber"],
    scope: byOrganization,
  },
  {
    model: "custom_field_definitions",
    key: "customFields",
    text: ["name", "options"],
    scope: byOrganization,
  },
  {
    model: "custom_field_values",
    key: "customFieldValues",
    refs: ["entityId"],
    text: ["value"],
    scope: through("custom_field_definitions"),
  },
  {
    model: "label_templates",
    key: "labelTemplates",
    text: ["name", "layout"],
    scope: byOrganization,
  },
  {
    model: "Department",
    key: "departments",
    text: ["name", "description"],
    scope: byOrganization,
  },
  {
    model: "Webhook",
    key: "webhooks",
    text: ["name"],
    secret: ["secret", "url"],
    scope: byOrganization,
  },
  {
    model: "WebhookDelivery",
    key: "webhookDeliveries",
    text: ["payload", "response", "error"],
    json: ["payload"],
    dbName: "webhook_deliveries",
    // Whatever the receiving server answered, which can echo a token.
    secret: ["response", "error"],
    scope: through("webhook"),
  },
  {
    model: "IntuneSyncLog",
    key: "intuneSyncLogs",
    text: ["errors", "triggeredBy"],
    json: ["errors"],
    dbName: "intune_sync_logs",
    scope: byOrganization,
  },
  {
    model: "LdapSyncLog",
    key: "directorySyncLogs",
    text: ["errors", "triggeredBy"],
    json: ["errors"],
    dbName: "ldap_sync_logs",
    usernames: true,
    scope: byOrganization,
  },
];

/** Tables that hold nothing about a person, each with the reason. */
export const TABLES_WITHOUT_PERSONAL_DATA: Record<string, string> = {
  Organization: "the organization's own record and settings",
  OrganizationStorageConfig: "storage connection",
  Role: "role names and rights",
  StockAlert: "stock thresholds",
  AutomationActionMark: "which rule has acted on which record",
  accessorieCategoryType: "category names",
  assetCategoryType: "category names",
  consumableCategoryType: "category names",
  licenceCategoryType: "category names",
  ComponentCategory: "category names",
  statusType: "status names",
  status_transitions: "status workflow",
  depreciation_settings: "depreciation rules",
  manufacturer: "companies",
  model: "product names",
  email_templates: "platform templates",
  OrganizationPurge: "ids, dates and counts of a deleted organization",
  system_settings: "platform configuration",
  EulaTemplate: "published legal text, which signatures refer to",
  verification: "short-lived links, removed on erasure, holding only secrets",
};
