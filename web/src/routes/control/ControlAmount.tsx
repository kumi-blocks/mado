import {useTranslation} from "react-i18next";
import {Amount} from "@/components/data/Amount";
import {findAssetScale} from "./amounts";

// ControlAmount shows an amount with the decimals of its currency, or in the minor unit, and saying so, when the asset
// is not an ISO currency.
export function ControlAmount({minor, asset, className}: {minor: string; asset: string; className?: string}) {
  const {t} = useTranslation("control");
  const scale = findAssetScale(asset);
  return (
    <span title={scale === undefined ? t("amounts.minorUnit") : undefined}>
      <Amount minor={minor} scale={scale ?? 0} asset={asset} className={className} />
    </span>
  );
}
