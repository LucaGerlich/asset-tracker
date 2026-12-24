import { requirePageAccess } from "@/lib/page-guards";
import {
  getCategories,
  getLocation,
  getManufacturers,
  getModel,
  getStatus,
  getSuppliers,
  getUserOptions,
} from "@/lib/data";
import AssetCreateForm from "./ui/AssetCreateForm";
import Breadcrumb from "@/components/Breadcrumb";

export const metadata = {
  title: "Asset Tracker - Create Asset",
};

export default async function Page() {
  const ctx = await requirePageAccess({ permission: "asset:create" });

  const [
    categories,
    locations,
    manufacturers,
    models,
    statuses,
    suppliers,
    users,
  ] = await Promise.all([
    getCategories(),
    getLocation(),
    getManufacturers(),
    getModel(),
    getStatus(),
    getSuppliers(),
    // Assigning an asset directly is an administrator's action.
    ctx.isAdmin ? getUserOptions() : [],
  ]);

  return (
    <>
      <Breadcrumb
        options={[
          { label: "Home", href: "/" },
          { label: "Assets", href: "/assets" },
          { label: "Create Asset" },
        ]}
      />
      <AssetCreateForm
        categories={categories}
        locations={locations}
        manufacturers={manufacturers}
        models={models}
        statuses={statuses}
        suppliers={suppliers}
        users={users}
        canAssign={ctx.isAdmin}
      />
    </>
  );
}
