import { requirePageAccess } from "@/lib/page-guards";
import { Suspense } from "react";
import Breadcrumb from "@/components/Breadcrumb";
import {
  getComponents,
  getComponentCategories,
  getManufacturers,
  getSuppliers,
} from "@/lib/data";
import ComponentsTable from "./ui/ComponentsTable";

export const metadata = {
  title: "Asset Tracker - Components",
  description: "Manage trackable parts and hardware components",
};

export default async function Page() {
  await requirePageAccess({ permission: "component:view" });

  const [componentsRaw, categories, manufacturers, suppliers] =
    await Promise.all([
      getComponents(),
      getComponentCategories(),
      getManufacturers(),
      getSuppliers(),
    ]);

  const items = componentsRaw.map((item) => ({
    ...item,
    purchasePrice:
      item.purchasePrice !== null && item.purchasePrice !== undefined
        ? Number(item.purchasePrice)
        : null,
    // Rows read from the cache carry their dates as strings, fresh rows as Date.
    purchaseDate: item.purchaseDate
      ? new Date(item.purchaseDate).toISOString()
      : null,
    createdAt: item.createdAt ? new Date(item.createdAt).toISOString() : null,
    updatedAt: item.updatedAt ? new Date(item.updatedAt).toISOString() : null,
  }));

  return (
    <div>
      <Breadcrumb
        options={[
          { label: "Home", href: "/" },
          { label: "Components", href: "/components" },
        ]}
      />
      <Suspense fallback={null}>
        <ComponentsTable
          items={items}
          categories={categories}
          manufacturers={manufacturers}
          suppliers={suppliers}
        />
      </Suspense>
    </div>
  );
}
