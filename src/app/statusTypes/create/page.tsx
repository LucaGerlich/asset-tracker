import { requirePageAccess } from "@/lib/page-guards";
import StatusTypeCreateForm from "./ui/StatusTypeCreateForm";
import Breadcrumb from "@/components/Breadcrumb";

export const metadata = {
  title: "Asset Tracker - Create Status Type",
};

export default async function Page() {
  await requirePageAccess({});

  return (
    <>
      <Breadcrumb
        options={[
          { label: "Home", href: "/" },
          { label: "Status Types", href: "/statusTypes" },
          { label: "Create Status Type" },
        ]}
      />
      <StatusTypeCreateForm />
    </>
  );
}
