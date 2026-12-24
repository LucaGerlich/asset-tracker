import type { ValueKind } from "@/lib/import-values";

/** What the import reads per entity; shared by the form and the server. */

export const IMPORT_ENTITIES = [
  "asset",
  "accessory",
  "consumable",
  "licence",
  "user",
  "location",
] as const;

export type ImportEntity = (typeof IMPORT_ENTITIES)[number];

export const ENTITY_FIELDS: Record<ImportEntity, string[]> = {
  asset: [
    "assetname",
    "assettag",
    "serialnumber",
    "specs",
    "notes",
    "purchaseprice",
    "purchasedate",
    "mobile",
    "requestable",
  ],
  accessory: [
    "accessoriename",
    "accessorietag",
    "purchaseprice",
    "purchasedate",
    "requestable",
  ],
  consumable: [
    "consumablename",
    "purchaseprice",
    "purchasedate",
    "quantity",
    "minQuantity",
  ],
  licence: [
    "licencekey",
    "licensedtoemail",
    "purchaseprice",
    "purchasedate",
    "expirationdate",
    "notes",
    "requestable",
  ],
  user: ["username", "email", "firstname", "lastname", "isadmin", "canrequest"],
  location: ["locationname", "street", "housenumber", "city", "country"],
};

/** Fields the file must have a column for. */
export const REQUIRED_FIELDS: Record<ImportEntity, string[]> = {
  asset: ["assetname", "assettag", "serialnumber"],
  accessory: ["accessoriename", "accessorietag"],
  consumable: ["consumablename"],
  licence: [],
  user: ["username", "firstname", "lastname"],
  location: ["locationname"],
};

/** Fields every row needs a value in. */
export const REQUIRED_VALUES: Record<ImportEntity, string[]> = {
  asset: ["assetname", "assettag", "serialnumber"],
  accessory: ["accessoriename"],
  consumable: ["consumablename"],
  licence: [],
  user: ["firstname", "lastname"],
  location: ["locationname"],
};

export const FIELD_KINDS: Partial<Record<string, ValueKind>> = {
  purchaseprice: "money",
  purchasedate: "date",
  expirationdate: "date",
  quantity: "integer",
  minQuantity: "integer",
  seatcount: "integer",
  mobile: "boolean",
  requestable: "boolean",
  isadmin: "boolean",
  canrequest: "boolean",
};

export const FIELD_LABELS: Record<string, string> = {
  assetname: "Asset Name",
  assettag: "Asset Tag",
  serialnumber: "Serial Number",
  specs: "Specifications",
  notes: "Notes",
  purchaseprice: "Purchase Price",
  purchasedate: "Purchase Date",
  mobile: "Mobile",
  requestable: "Requestable",
  accessoriename: "Accessory Name",
  accessorietag: "Accessory Tag",
  consumablename: "Consumable Name",
  quantity: "Quantity",
  minQuantity: "Min Quantity",
  licencekey: "Licence Key",
  licensedtoemail: "Licensed To (Email)",
  expirationdate: "Expiration Date",
  seatcount: "Seats",
  username: "Username",
  email: "Email",
  firstname: "First Name",
  lastname: "Last Name",
  isadmin: "Is Admin",
  canrequest: "Can Request",
  locationname: "Location Name",
  street: "Street",
  housenumber: "House Number",
  city: "City",
  country: "Country",
};

/** Headers the app's own exports use for a field. */
const HEADER_ALIASES: Partial<Record<ImportEntity, Record<string, string>>> = {
  asset: { assetname: "name" },
  accessory: { accessoriename: "name", accessorietag: "tag" },
  consumable: { consumablename: "name" },
  user: { isadmin: "admin" },
};

/** Read from a column when the file has it, although the form has no field. */
const EXTRA_FIELDS: Partial<Record<ImportEntity, string[]>> = {
  licence: ["seatcount"],
};

/** field → column index; -1 marks a field without a column. */
export type ColumnMapping = Record<string, number>;

const normalize = (text: string) =>
  text.toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * Match headers to fields: whole names first, then (when guessing) headers
 * that contain a field name or are part of one. A column serves one field.
 */
export function matchColumns(
  entity: ImportEntity,
  headers: string[],
  { guess = true }: { guess?: boolean } = {},
): ColumnMapping {
  const names = headers.map(normalize);
  const taken = new Set<number>();
  const fields = ENTITY_FIELDS[entity];
  const mapping: ColumnMapping = Object.fromEntries(
    fields.map((field) => [field, -1]),
  );
  const assign = (
    field: string,
    fits: (header: string, name: string) => boolean,
  ) => {
    if (mapping[field] !== -1) return;
    const index = names.findIndex(
      (header, i) => !taken.has(i) && fits(header, normalize(field)),
    );
    if (index === -1) return;
    mapping[field] = index;
    taken.add(index);
  };

  for (const field of fields) {
    assign(field, (header, name) => header === name);
  }
  for (const field of fields) {
    const alias = HEADER_ALIASES[entity]?.[field];
    if (alias) assign(field, (header) => header === alias);
  }
  if (guess) {
    for (const field of fields) {
      assign(field, (header, name) => header.includes(name));
    }
    for (const field of fields) {
      assign(
        field,
        (header, name) => header.length >= 3 && name.includes(header),
      );
    }
  }
  return mapping;
}

/** Columns the server reads by their header, mapped or not. */
export function extraColumns(
  entity: ImportEntity,
  headers: string[],
): ColumnMapping {
  const names = headers.map(normalize);
  const fields = [
    ...(EXTRA_FIELDS[entity] ?? []),
    ...(REFERENCE_FIELDS[entity] ?? []).map((reference) => reference.field),
  ];
  return Object.fromEntries(
    fields
      .map((field) => [field, names.indexOf(field)] as const)
      .filter(([, index]) => index !== -1),
  );
}

export type ReferenceField =
  | "manufacturerid"
  | "supplierid"
  | "statustypeid"
  | "locationid"
  | "modelid"
  | "accessoriecategorytypeid"
  | "consumablecategorytypeid"
  | "licencecategorytypeid";

export interface Reference {
  field: ReferenceField;
  kind:
    | "manufacturer"
    | "supplier"
    | "statusType"
    | "location"
    | "model"
    | "accessoryCategory"
    | "consumableCategory"
    | "licenceCategory";
  label: string;
}

const MANUFACTURER: Reference = {
  field: "manufacturerid",
  kind: "manufacturer",
  label: "manufacturer",
};
const SUPPLIER: Reference = {
  field: "supplierid",
  kind: "supplier",
  label: "supplier",
};

/** References an item cannot be saved without. */
export const REFERENCE_FIELDS: Partial<Record<ImportEntity, Reference[]>> = {
  accessory: [
    MANUFACTURER,
    SUPPLIER,
    { field: "statustypeid", kind: "statusType", label: "status" },
    { field: "locationid", kind: "location", label: "location" },
    { field: "modelid", kind: "model", label: "model" },
    {
      field: "accessoriecategorytypeid",
      kind: "accessoryCategory",
      label: "category",
    },
  ],
  consumable: [
    MANUFACTURER,
    SUPPLIER,
    {
      field: "consumablecategorytypeid",
      kind: "consumableCategory",
      label: "category",
    },
  ],
  licence: [
    MANUFACTURER,
    SUPPLIER,
    {
      field: "licencecategorytypeid",
      kind: "licenceCategory",
      label: "category",
    },
  ],
};

/**
 * The references the import form offers a default for: required when the file
 * has no column for it, optional when the column has empty cells.
 */
export function referencesToChoose(
  entity: ImportEntity,
  headers: string[],
  rows: { cells: string[] }[],
): (Reference & { required: boolean })[] {
  const columns = extraColumns(entity, headers);
  return (REFERENCE_FIELDS[entity] ?? []).flatMap((reference) => {
    const index = columns[reference.field];
    const required = index === undefined;
    return required || rows.some((row) => !row.cells[index])
      ? [{ ...reference, required }]
      : [];
  });
}
