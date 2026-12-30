import type { Prisma } from "@prisma/client";
import {
  ORGANIZATION_TABLES,
  type OrganizationScope,
  type OrganizationTable,
} from "@/lib/organization-data";

export interface Delegate {
  findMany: (args: object) => Promise<Record<string, unknown>[]>;
  count: (args: object) => Promise<number>;
}

export function delegateOf(
  db: Prisma.TransactionClient,
  model: string,
): Delegate {
  const delegates = db as unknown as Record<string, Delegate>;
  return delegates[model.charAt(0).toLowerCase() + model.slice(1)];
}

export const exportedTables: OrganizationTable[] = ORGANIZATION_TABLES.filter(
  (table) => table.exported,
);

export function tableOfModel(model: string): OrganizationTable {
  return ORGANIZATION_TABLES.find((table) => table.model === model);
}

/** The rows the export hands out, which can be fewer than the rows there are. */
export function exportWhere(
  { rows, exportRows }: OrganizationTable,
  scope: OrganizationScope,
): Record<string, unknown> {
  return (exportRows ?? rows)(scope);
}
