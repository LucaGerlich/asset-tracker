export interface SearchableField {
  key: string;
  label: string;
  type: "text" | "number" | "date";
  /** If true, this is a custom field and key is the custom_field_definitions.id */
  isCustom?: boolean;
}

import { getSearchableEntities } from "./entity-registry";
import { LICENCE_HOLDER_PERMISSIONS } from "./licence-key-markers";
import type { Permission } from "./rbac";

const searchable = getSearchableEntities();
const searchableKeys = searchable.map((e) => e.key);

export type SearchableEntity = (typeof searchableKeys)[number];

export const ENTITY_LABELS = Object.fromEntries(
  searchable.map((e) => [e.key, e.label]),
) as Record<SearchableEntity, string>;

/** Permission needed to search each kind of record. */
export const SEARCH_VIEW_PERMISSION: Record<SearchableEntity, Permission> = {
  asset: "asset:view",
  accessory: "accessory:view",
  consumable: "consumable:view",
  licence: "license:view",
  component: "component:view",
};

/**
 * Fields that name a person, searchable only with one of the listed
 * permissions.
 */
export const RESTRICTED_SEARCH_FIELDS: Record<string, readonly Permission[]> = {
  licensedtoemail: LICENCE_HOLDER_PERMISSIONS,
};

/** The restricted fields closed to someone with these permissions. */
export function restrictedSearchFields(
  permissions: ReadonlySet<string>,
): string[] {
  return Object.entries(RESTRICTED_SEARCH_FIELDS)
    .filter(([, needed]) => !needed.some((p) => permissions.has(p)))
    .map(([field]) => field);
}

export const ENTITY_ID_FIELD = Object.fromEntries(
  searchable.map((e) => [e.key, e.idField]),
) as Record<SearchableEntity, string>;

export const ENTITY_NAME_FIELD = Object.fromEntries(
  searchable.map((e) => [e.key, e.nameField]),
) as Record<SearchableEntity, string>;

export const ENTITY_DETAIL_PATH = Object.fromEntries(
  searchable.map((e) => [e.key, e.detailPath]),
) as Record<SearchableEntity, string>;

export const SEARCHABLE_FIELDS: Record<SearchableEntity, SearchableField[]> = {
  asset: [
    { key: "assetname", label: "Name", type: "text" },
    { key: "assettag", label: "Tag", type: "text" },
    { key: "serialnumber", label: "Serial Number", type: "text" },
    { key: "purchaseprice", label: "Purchase Price", type: "number" },
    { key: "creation_date", label: "Created", type: "date" },
    { key: "warrantyExpires", label: "Warranty Expires", type: "date" },
    { key: "purchasedate", label: "Purchase Date", type: "date" },
    { key: "specs", label: "Specs", type: "text" },
    { key: "notes", label: "Notes", type: "text" },
  ],
  accessory: [
    { key: "accessoriename", label: "Name", type: "text" },
    { key: "accessorietag", label: "Tag", type: "text" },
    { key: "purchaseprice", label: "Purchase Price", type: "number" },
    { key: "purchasedate", label: "Purchase Date", type: "date" },
    { key: "creation_date", label: "Created", type: "date" },
  ],
  consumable: [
    { key: "consumablename", label: "Name", type: "text" },
    { key: "purchaseprice", label: "Purchase Price", type: "number" },
    { key: "purchasedate", label: "Purchase Date", type: "date" },
    { key: "quantity", label: "Quantity", type: "number" },
    { key: "minQuantity", label: "Min Quantity", type: "number" },
    { key: "creation_date", label: "Created", type: "date" },
  ],
  licence: [
    { key: "licensedtoemail", label: "Licensed To Email", type: "text" },
    { key: "purchaseprice", label: "Purchase Price", type: "number" },
    { key: "purchasedate", label: "Purchase Date", type: "date" },
    { key: "expirationdate", label: "Expiration Date", type: "date" },
    { key: "seatCount", label: "Seat Count", type: "number" },
    { key: "creation_date", label: "Created", type: "date" },
    { key: "notes", label: "Notes", type: "text" },
  ],
  component: [
    { key: "name", label: "Name", type: "text" },
    { key: "serialNumber", label: "Serial Number", type: "text" },
    { key: "totalQuantity", label: "Total Quantity", type: "number" },
    { key: "remainingQuantity", label: "Remaining Quantity", type: "number" },
    { key: "purchasePrice", label: "Purchase Price", type: "number" },
    { key: "purchaseDate", label: "Purchase Date", type: "date" },
    { key: "minQuantity", label: "Min Quantity", type: "number" },
    { key: "createdAt", label: "Created", type: "date" },
  ],
};

export type FilterOperator =
  "eq" | "neq" | "gt" | "lt" | "gte" | "lte" | "contains";

export interface SearchFilter {
  field: string;
  op: FilterOperator;
  value: string;
  isCustom?: boolean;
}

export const OPERATOR_LABELS: Record<FilterOperator, string> = {
  eq: "equals",
  neq: "not equals",
  gt: "greater than",
  lt: "less than",
  gte: "greater than or equal",
  lte: "less than or equal",
  contains: "contains",
};

/** Map entity type strings from custom_field_definitions.entityType to our SearchableEntity */
export const CUSTOM_FIELD_ENTITY_MAP: Record<string, SearchableEntity> = {
  asset: "asset",
  accessory: "accessory",
  consumable: "consumable",
  licence: "licence",
  component: "component",
};
