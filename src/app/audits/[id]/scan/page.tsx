import { notFound, redirect } from "next/navigation";
import { getAuditCampaignById, getLocation } from "@/lib/data";
import { requirePageAccess } from "@/lib/page-guards";
import Breadcrumb from "@/components/Breadcrumb";
import { auditEntryAsset } from "@/lib/audit-entry";
import AuditScanClient from "./ui/AuditScanClient";

interface PageProps {
  params: Promise<{ id: string }>;
}

export const metadata = { title: "Asset Tracker - Audit Scan" };

export default async function AuditScanPage({ params }: PageProps) {
  const { id } = await params;
  await requirePageAccess({ permission: "audit_campaign:scan" });

  let campaign;
  try {
    campaign = await getAuditCampaignById(id);
  } catch {
    notFound();
  }

  if (campaign.status !== "active") {
    redirect(`/audits/${id}`);
  }

  const entries = campaign.entries.map((e) => {
    const asset = auditEntryAsset(e, campaign.status);
    return {
      id: e.id,
      assetId: e.assetId,
      status: e.status,
      auditedAt: e.auditedAt?.toISOString() ?? null,
      assetName: asset.name,
      assetTag: asset.tag,
    };
  });
  const locations = await getLocation();

  const breadcrumbOptions = [
    { label: "Home", href: "/" },
    { label: "Audits", href: "/audits" },
    { label: campaign.name, href: `/audits/${id}` },
    { label: "Scan", href: `/audits/${id}/scan` },
  ];

  return (
    <>
      <Breadcrumb options={breadcrumbOptions} />
      <div className="p-6">
        <AuditScanClient
          campaignId={id}
          campaignName={campaign.name}
          entries={entries}
          locations={locations}
        />
      </div>
    </>
  );
}
