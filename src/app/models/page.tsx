import Breadcrumb from "@/components/Breadcrumb";
import { getOrganizationContext } from "@/lib/organization-context";
import ModelsTable from "../../ui/models/ModelsTable";
import { getModel } from "@/lib/data";
import { requireAuth } from "@/lib/auth-guards";

export const metadata = {
  title: "Asset Tracker - Models",
  description: "Asset management tool",
};

export default async function Page() {
  await requireAuth();
  const ctx = await getOrganizationContext();
  const modelsRaw = await getModel();
  const models = modelsRaw.map((item) => ({
    ...item,
  }));
  return (
    <div>
      <Breadcrumb
        options={[
          { label: "Home", href: "/" },
          { label: "Models", href: "/models" },
        ]}
      />
      <ModelsTable items={models} canManage={ctx?.isAdmin ?? false} />
    </div>
  );
}
