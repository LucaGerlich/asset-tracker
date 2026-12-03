import Breadcrumb from "@/components/Breadcrumb";
import ScannerPageClient from "./ui/ScannerPageClient";
import { requireAuth } from "@/lib/auth-guards";

export const metadata = {
  title: "Asset Tracker - QR Scanner",
  description: "Scan and generate QR codes for assets",
};

export default async function Page() {
  const session = await requireAuth();
  const isAdmin = session.user.isAdmin ?? false;

  return (
    <>
      <Breadcrumb
        options={[
          { label: "Home", href: "/" },
          { label: "QR Scanner", href: "/scanner" },
        ]}
      />
      <ScannerPageClient isAdmin={isAdmin} />
    </>
  );
}
