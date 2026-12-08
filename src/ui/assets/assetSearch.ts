interface SearchableAsset {
  assetname?: string | null;
  assettag?: string | null;
  serialnumber?: string | null;
}

// Apple serials have 10 or 12 characters; the barcode on the box prefixes
// them with "S". A query of 11 or 13 characters starting with "s" also
// matches the serial without that prefix.
const APPLE_PREFIXED_LENGTHS = new Set([11, 13]);

export function matchesAssetSearch(
  asset: SearchableAsset,
  query: string,
): boolean {
  const needle = query.toLowerCase();
  const serial = asset.serialnumber?.toLowerCase();
  if (
    asset.assetname?.toLowerCase().includes(needle) ||
    asset.assettag?.toLowerCase().includes(needle) ||
    serial?.includes(needle)
  ) {
    return true;
  }
  return (
    !!serial &&
    needle.startsWith("s") &&
    APPLE_PREFIXED_LENGTHS.has(needle.length) &&
    serial.includes(needle.slice(1))
  );
}
