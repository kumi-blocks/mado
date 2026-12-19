import {cn} from "cn";
import {formatAmount} from "@/lib/money";

interface AmountProps {
  minor: string;
  scale: number;
  asset: string;
  // signed shows + and − and colours credits and debits; muted greys out a zero.
  signed?: boolean;
  className?: string;
}

// Amount shows money as Kura keeps it, in the asset's minor unit, formatted for the asset's currency.
export function Amount({minor, scale, asset, signed, className}: AmountProps) {
  const negative = minor.startsWith("-");
  const zero = /^-?0+$/.test(minor);
  return (
    <span
      data-asset={asset}
      className={cn(
        "font-mono text-[13px] whitespace-nowrap tabular-nums",
        signed && !zero && (negative ? "text-destructive" : "text-success"),
        zero && "text-muted-foreground",
        className,
      )}
    >
      {formatAmount(minor, scale, asset, {signed})}
    </span>
  );
}
