import { requirePageAccess } from "@/lib/page-guards";
import Breadcrumb from "@/components/Breadcrumb";
import DuplicatesPage from "./ui/DuplicatesPage";

export const metadata = {
  title: "Asset Tracker - Duplicate Detection",
  description: "Find potential duplicate assets",
};

export default async function Page() {
  await requirePageAccess({});

  return (
    <>
      <Breadcrumb
        options={[
          { label: "Home", href: "/" },
          { label: "Duplicates", href: "/duplicates" },
        ]}
      />
      <DuplicatesPage />
    </>
  );
}
