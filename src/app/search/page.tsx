import Breadcrumb from "@/components/Breadcrumb";
import AdvancedSearchClient from "./ui/AdvancedSearchClient";
import { requireAuth } from "@/lib/auth-guards";
import { redirect } from "next/navigation";
import { getOrganizationContext } from "@/lib/organization-context";
import {
  SEARCH_VIEW_PERMISSION,
  restrictedSearchFields,
} from "@/lib/search-fields";

export const metadata = {
  title: "Asset Tracker - Advanced Search",
  description: "Search across all entities with advanced filters",
};

export default async function AdvancedSearchPage() {
  await requireAuth();
  const ctx = await getOrganizationContext();
  if (!ctx) {
    redirect("/login");
  }
  const entities = Object.entries(SEARCH_VIEW_PERMISSION)
    .filter(([, permission]) => ctx.permissions.has(permission))
    .map(([entity]) => entity);

  return (
    <div className="space-y-6 p-6">
      <Breadcrumb
        options={[
          { label: "Home", href: "/" },
          { label: "Advanced Search", href: "/search" },
        ]}
      />
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-title">Advanced Search</h1>
          <p className="text-muted-foreground mt-1 text-sm">
            Build filters to search across assets, accessories, consumables,
            licences, and components.
          </p>
        </div>
      </div>
      {entities.length > 0 ? (
        <AdvancedSearchClient
          entities={entities}
          hiddenFields={restrictedSearchFields(ctx.permissions)}
        />
      ) : (
        <p className="text-muted-foreground text-sm">
          Your role does not include viewing any of these records.
        </p>
      )}
    </div>
  );
}
