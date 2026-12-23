const currencies = new Set(Intl.supportedValuesOf("currency"));

// findAssetScale answers how many decimals an ISO currency has. Mamori keeps no scale, so any other asset has none and
// its amounts read in the minor unit.
export function findAssetScale(asset: string): number | undefined {
  if (!currencies.has(asset)) return undefined;
  return new Intl.NumberFormat("en", {style: "currency", currency: asset}).resolvedOptions().maximumFractionDigits;
}
