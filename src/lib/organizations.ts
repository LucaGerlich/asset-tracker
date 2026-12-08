import type { Prisma } from "@prisma/client";
import { parseNewOrgEntitlements } from "@/lib/control-plane/config";
import { isCloudMode } from "@/lib/deployment-mode";
import type { Entitlements } from "@/lib/entitlements-shared";

/**
 * The organization columns tenant-facing routes may return. Billing columns,
 * entitlements, lockedAt and suspendedAt never leave the server through them.
 */
export const organizationApiSelect = {
  id: true,
  name: true,
  slug: true,
  description: true,
  settings: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.OrganizationSelect;

export type OrganizationApiRow = Prisma.OrganizationGetPayload<{
  select: typeof organizationApiSelect;
}>;

/** Legacy billing columns, written while legacy billing exists. */
export interface LegacyOrganizationColumns {
  plan: string;
  trialEndsAt: Date | null;
  maxAssets: number;
  maxUsers: number;
}

export interface CreateOrganizationInput {
  name: string;
  slug: string;
  description?: string | null;
  settings?: Prisma.InputJsonValue;
  /** Stored as given. Without it, cloud mode stores NEW_ORG_ENTITLEMENTS. */
  entitlements?: Entitlements;
  legacy?: Partial<LegacyOrganizationColumns>;
}

/**
 * The one place that inserts an organization row. It only writes the row: the
 * caller creates the first admin and the defaults in the same transaction and
 * announces the organization once the transaction has resolved.
 *
 * Stored entitlements, in order: the explicit argument; in cloud mode
 * NEW_ORG_ENTITLEMENTS (throws when missing or invalid, which startup
 * validation rules out); otherwise nothing, which is SQL NULL. A JSON null is
 * never written, so NULL always means "not set".
 */
export async function createOrganization(
  tx: Prisma.TransactionClient,
  input: CreateOrganizationInput,
): Promise<OrganizationApiRow> {
  const entitlements =
    input.entitlements ??
    (isCloudMode() ? parseNewOrgEntitlements() : undefined);

  return tx.organization.create({
    data: {
      name: input.name,
      slug: input.slug,
      description: input.description,
      ...(input.settings === undefined ? {} : { settings: input.settings }),
      ...input.legacy,
      ...(entitlements === undefined ? {} : { entitlements }),
    },
    select: organizationApiSelect,
  });
}
