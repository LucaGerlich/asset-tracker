/**
 * Rows that name the organization without a foreign key can still be written
 * while its rows go: the delivery of an event, the log of a running sync.
 */
import prisma from "@/lib/prisma";
import { ORGANIZATION_TABLES } from "@/lib/organization-data";
import { addDeletedRows } from "@/lib/organization-purge/record";

const WITHOUT_A_KEY = ["WebhookDelivery", "IntuneSyncLog", "audit_logs"];

type Delegates = Record<
  string,
  { deleteMany: (args: object) => Promise<{ count: number }> }
>;

/** After the organization and its members are gone. */
export async function deleteStragglers(organizationId: string): Promise<void> {
  const scope = { organizationId, userIds: [], emails: [] };
  const delegates = prisma as unknown as Delegates;
  const deleted: Record<string, number> = {};
  for (const { model, table, rows } of ORGANIZATION_TABLES) {
    if (!WITHOUT_A_KEY.includes(model)) continue;
    const delegate = delegates[model.charAt(0).toLowerCase() + model.slice(1)];
    deleted[table] = (await delegate.deleteMany({ where: rows(scope) })).count;
  }
  await addDeletedRows(organizationId, deleted);
}
