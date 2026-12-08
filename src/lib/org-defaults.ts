import type { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { DEFAULT_LABEL_LAYOUT } from "@/lib/label-renderer";

const DEFAULT_STATUS_TYPES = [
  { name: "Active", color: "#22c55e", isDefault: true },
  { name: "Available", color: "#3b82f6", isDefault: false },
  { name: "Pending", color: "#f59e0b", isDefault: false },
  { name: "Archived", color: "#6b7280", isDefault: false },
  { name: "Out for Repair", color: "#ef4444", isDefault: false },
  { name: "Lost/Stolen", color: "#dc2626", isDefault: false },
  { name: "Retired", color: "#9ca3af", isDefault: false },
  { name: "Reserved", color: "#8b5cf6", isDefault: false },
  { name: "In Transit", color: "#06b6d4", isDefault: false },
  { name: "Disposed", color: "#374151", isDefault: false },
];

const DEFAULT_ASSET_CATEGORIES = [
  "Laptop",
  "Desktop",
  "Smartphone",
  "Tablet",
  "Display",
  "Phone",
  "Printer",
  "Server",
  "Network Equipment",
  "Storage Device",
  "Audio/Video Equipment",
  "Furniture",
  "Vehicle",
  "Other",
];

const DEFAULT_ACCESSORY_CATEGORIES = [
  "Keyboard",
  "Mouse",
  "Headset",
  "Webcam",
  "Cable",
  "Adapter",
  "Docking Station",
  "Bag/Case",
  "Charger",
  "Stand/Mount",
  "USB Drive",
  "Other",
];

const DEFAULT_CONSUMABLE_CATEGORIES = [
  "Ink Cartridge",
  "Toner",
  "Paper",
  "Label",
  "Battery",
  "Cleaning Supply",
  "Cable Tie/Velcro",
  "Thermal Paste",
  "Other",
];

const DEFAULT_LICENCE_CATEGORIES = [
  "Operating System",
  "Productivity Software",
  "Development Tools",
  "Security Software",
  "Cloud Service",
  "Design Software",
  "Communication Software",
  "Database Software",
  "Other",
];

/**
 * Seed default status types, categories for a newly created organization.
 * Called during registration to give new orgs a usable starting set.
 *
 * Pass the transaction client when the organization was created inside a
 * transaction, so the rows commit or roll back with it.
 */
export async function seedOrgDefaults(
  organizationId: string,
  db: Prisma.TransactionClient = prisma,
): Promise<void> {
  await db.statusType.createMany({
    data: DEFAULT_STATUS_TYPES.map((st) => ({
      statustypename: st.name,
      color: st.color,
      isDefault: st.isDefault,
      organizationId,
    })),
  });

  await db.assetCategoryType.createMany({
    data: DEFAULT_ASSET_CATEGORIES.map((name) => ({
      assetcategorytypename: name,
      organizationId,
    })),
  });

  await db.accessorieCategoryType.createMany({
    data: DEFAULT_ACCESSORY_CATEGORIES.map((name) => ({
      accessoriecategorytypename: name,
      organizationId,
    })),
  });

  await db.consumableCategoryType.createMany({
    data: DEFAULT_CONSUMABLE_CATEGORIES.map((name) => ({
      consumablecategorytypename: name,
      organizationId,
    })),
  });

  await db.licenceCategoryType.createMany({
    data: DEFAULT_LICENCE_CATEGORIES.map((name) => ({
      licencecategorytypename: name,
      organizationId,
    })),
  });

  // Label templates are per organization; start with the admin UI's defaults.
  await db.label_templates.create({
    data: {
      name: "Standard label",
      width: 2,
      height: 1,
      layout: DEFAULT_LABEL_LAYOUT,
      includeQR: true,
      includeLogo: false,
      fields: JSON.stringify(["assetName", "assetTag", "serialNumber"]),
      isDefault: true,
      organizationId,
      updatedAt: new Date(),
    },
  });
}
