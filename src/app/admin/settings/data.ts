import prisma from "@/lib/prisma";

/*
 * Organization-scoped loaders for the admin settings page. Each one takes the
 * viewer's organization and returns an empty list when there is none: an admin
 * without an organization owns no users, definitions or settings, and passing
 * a missing organizationId to Prisma would either match org-less rows
 * (null) or drop the filter altogether (undefined).
 */

export async function getUsers(organizationId: string | null) {
  if (!organizationId) return [];
  return await prisma.user.findMany({
    where: { organizationId },
    select: {
      userid: true,
      username: true,
      firstname: true,
      lastname: true,
      email: true,
      isadmin: true,
      canrequest: true,
      creation_date: true,
    },
    orderBy: [{ isadmin: "desc" }, { lastname: "asc" }],
  });
}

export async function getStatusTypes(organizationId: string | null) {
  if (!organizationId) return [];
  return await prisma.statusType.findMany({
    where: { organizationId },
    orderBy: { statustypename: "asc" },
  });
}

export async function getCustomFields(organizationId: string | null) {
  if (!organizationId) return [];
  return await prisma.custom_field_definitions.findMany({
    where: { organizationId },
    orderBy: [{ entityType: "asc" }, { displayOrder: "asc" }],
  });
}

/**
 * Every asset category of the organization with its depreciation setting, as
 * plain values for the settings tab.
 */
export async function getDepreciationCategories(organizationId: string | null) {
  if (!organizationId) return [];
  const categories = await prisma.assetCategoryType.findMany({
    where: { organizationId },
    include: { depreciation_settings: true },
    orderBy: { assetcategorytypename: "asc" },
  });
  return categories.map(({ depreciation_settings: setting, ...category }) => ({
    categoryId: category.assetcategorytypeid,
    name: category.assetcategorytypename,
    setting: setting
      ? {
          method: setting.method,
          usefulLifeYears: setting.usefulLifeYears,
          salvagePercent: Number(setting.salvagePercent),
        }
      : null,
  }));
}
