interface AuditedAsset {
  /** Copied onto the entry, so that it survives the asset. */
  assetName: string | null;
  assetTag: string | null;
  asset: { assetname: string; assettag: string } | null;
}

/**
 * Name and tag to show for an audit entry. A completed campaign shows them as
 * they were, an open one as they are now.
 */
export function auditEntryAsset(entry: AuditedAsset, campaignStatus: string) {
  const live = { name: entry.asset?.assetname, tag: entry.asset?.assettag };
  const kept = { name: entry.assetName, tag: entry.assetTag };
  const [first, second] =
    campaignStatus === "completed" ? [kept, live] : [live, kept];
  return {
    name: first.name ?? second.name ?? "",
    tag: first.tag ?? second.tag ?? "",
  };
}
