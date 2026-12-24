import Breadcrumb from "@/components/Breadcrumb";
import AdvancedSearchClient from "./ui/AdvancedSearchClient";
import { requireAuth } from "@/lib/auth-guards";

export const metadata = {
  title: "Asset Tracker - Advanced Search",
  description: "Search across all entities with advanced filters",
};

export default async function AdvancedSearchPage() {
  await requireAuth();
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
      <AdvancedSearchClient />
    </div>
  );
}
