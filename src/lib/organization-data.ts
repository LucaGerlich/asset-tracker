/**
 * Which rows of the database belong to an organization. A test compares this
 * list with prisma/schema.prisma, so that a new table or secret column cannot
 * be forgotten.
 *
 * Most rows are found through their members, so load the scope and read the
 * rows while the organization and its members still exist.
 *
 * In neither list, because they are not in prisma/schema.prisma: cache,
 * rate_limits and account_lockouts. Their rows are short-lived, and their keys
 * can quote an id or an address.
 */
import { Prisma } from "@prisma/client";
import { AUDIT_ENTITIES } from "@/lib/audit-log";
import { auditScope, visibleAuditScope } from "@/lib/audit-scope";
import { PERSONAL_TABLES, type PersonalTable } from "@/lib/personal-data";
import { transitionsOfOrganization } from "@/lib/status-transitions";

export interface OrganizationScope {
  organizationId: string;
  /** The members. */
  userIds: string[];
  /** Their addresses, as stored and in lower case. */
  emails: string[];
}

export interface OrganizationTable {
  /** Model name in prisma/schema.prisma. */
  model: string;
  /** Table name in the database. */
  table: string;
  /** Primary key field. */
  id: string;
  /** Prisma filter for the organization's rows. */
  rows: (scope: OrganizationScope) => Record<string, unknown>;
  /** Filter for the export where it hands out fewer rows than `rows`. */
  exportRows?: (scope: OrganizationScope) => Record<string, unknown>;
  /** Columns that never leave the database in an export. */
  secret?: string[];
  /** How a column is rewritten before it is exported. */
  exportAs?: PersonalTable["exportAs"];
  /** False: the rows are the organization's, but no part of its export. */
  exported: boolean;
}

export async function loadOrganizationScope(
  db: Pick<Prisma.TransactionClient, "user">,
  organizationId: string,
): Promise<OrganizationScope> {
  // Prisma drops a filter on undefined, which would match every organization.
  if (!organizationId) throw new Error("An organization id is required");
  const users = await db.user.findMany({
    where: { organizationId },
    select: { userid: true, email: true },
  });
  const emails = users.flatMap(({ email }) =>
    email ? [email, email.toLowerCase()] : [],
  );
  return {
    organizationId,
    userIds: users.map((user) => user.userid),
    emails: [...new Set(emails)],
  };
}

const tableNames = new Map(
  Prisma.dmmf.datamodel.models.map((model) => [
    model.name,
    model.dbName ?? model.name,
  ]),
);

function entry(
  model: string,
  rows: OrganizationTable["rows"],
  differs: Partial<OrganizationTable> = {},
): OrganizationTable {
  return {
    model,
    table: tableNames.get(model) ?? model,
    id: "id",
    rows,
    exported: true,
    ...differs,
  };
}

const byOrganization = ({ organizationId }: OrganizationScope) => ({
  organizationId,
});
const through =
  (relation: string) =>
  ({ organizationId }: OrganizationScope) => ({
    [relation]: { organizationId },
  });

/** Where the whole organization differs from one person of it. */
const DIFFERENT: Record<string, Partial<OrganizationTable>> = {
  // Sign-in records: they mean nothing outside this installation.
  accounts: { exported: false },
  sessions: { exported: false },
  twoFactor: { exported: false },
  // The keys and webhook addresses are the organization's own.
  licence: { secret: ["licencekeyHash"] },
  Webhook: { secret: ["secret"] },
  audit_logs: {
    rows: ({ organizationId, userIds }) => ({
      OR: [
        auditScope(organizationId),
        { entity: AUDIT_ENTITIES.USER, entityId: { in: userIds } },
        // Whoever wrote them, the billing service included.
        { entity: AUDIT_ENTITIES.ORGANIZATION, entityId: organizationId },
      ],
    }),
    exportRows: ({ organizationId, userIds }) => ({
      ...visibleAuditScope(organizationId, userIds),
    }),
  },
  WebhookDelivery: {
    rows: ({ organizationId }) => ({
      OR: [
        { webhook: { organizationId } },
        // A webhook without an organization receives everybody's events.
        {
          webhook: { organizationId: null },
          payload: { path: ["organizationId"], equals: organizationId },
        },
      ],
    }),
    // Those deliveries went to the operator, not to the organization.
    exportRows: ({ organizationId }) => ({ webhook: { organizationId } }),
  },
};

/** No scope taken over from the personal data is about one person. */
const NO_PERSON = "";

const withPersonalData = PERSONAL_TABLES.map(
  ({ model, id, scope, secret, exportAs }) =>
    entry(
      model,
      ({ organizationId }) => scope({ organizationId, userId: NO_PERSON }),
      { id: id ?? "id", secret, exportAs, ...DIFFERENT[model] },
    ),
);

const withoutPersonalData = [
  entry("Organization", ({ organizationId }) => ({ id: organizationId }), {
    // Our references at the payment provider.
    secret: ["stripeCustomerId", "stripeSubscriptionId"],
  }),
  entry("OrganizationStorageConfig", byOrganization, {
    secret: ["accessKey", "secretKey"],
  }),
  entry("Role", byOrganization),
  entry("StockAlert", through("consumable")),
  entry("AutomationActionMark", through("rule")),
  entry("accessorieCategoryType", byOrganization, {
    id: "accessoriecategorytypeid",
  }),
  entry("assetCategoryType", byOrganization, { id: "assetcategorytypeid" }),
  entry("consumableCategoryType", byOrganization, {
    id: "consumablecategorytypeid",
  }),
  entry("licenceCategoryType", byOrganization, { id: "licencecategorytypeid" }),
  entry("ComponentCategory", byOrganization),
  entry("statusType", byOrganization, { id: "statustypeid" }),
  entry("status_transitions", ({ organizationId }) => ({
    ...transitionsOfOrganization(organizationId),
  })),
  entry("depreciation_settings", through("assetCategoryType")),
  entry("manufacturer", byOrganization, { id: "manufacturerid" }),
  entry("model", byOrganization, { id: "modelid" }),
  entry("EulaTemplate", byOrganization),
  // One-time links and codes of the members.
  entry(
    "verification",
    ({ userIds, emails }) => ({
      OR: [
        {
          identifier: {
            in: [...emails, ...userIds.map((id) => `set-password:${id}`)],
          },
        },
        { value: { in: userIds } },
      ],
    }),
    { exported: false },
  ),
  // Platform settings, except the one-time sign-in tokens of the members.
  entry(
    "system_settings",
    ({ userIds }) => ({
      settingKey: { startsWith: "sso.token." },
      // Without members this matches nothing.
      OR: userIds.map((id) => ({ settingValue: { contains: id } })),
    }),
    { exported: false },
  ),
];

/** Every table that can hold rows of an organization. */
export const ORGANIZATION_TABLES: OrganizationTable[] = [
  ...withPersonalData,
  ...withoutPersonalData,
];

/** Tables whose rows never belong to one organization, each with the reason. */
export const PLATFORM_TABLES: Record<string, string> = {
  email_templates: "mail templates shared by every organization",
  OrganizationPurge: "the record of a deleted one, which has to outlive it",
};
