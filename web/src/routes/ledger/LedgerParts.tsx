import {useTranslation} from "react-i18next";
import {Skeleton} from "@/components/ui/skeleton";
import {StatusBadge, type Tone} from "@/components/data/StatusBadge";
import {formatMinorUnits} from "@/lib/money";
import type {Account, Transaction} from "./queries";

const accountTones: Record<Account["status"], Tone> = {active: "success", blocked: "warning", closed: "neutral"};
const transactionTones: Record<Transaction["type"], Tone> = {
  posting: "neutral",
  hold_commit: "info",
  reversal: "warning",
  noted: "neutral",
};

// Amount shows money as Kura keeps it, in the asset's minor unit, with the asset's code after the figure.
export function Amount({minor, scale, asset}: {minor: string; scale: number; asset: string}) {
  return (
    <span className="whitespace-nowrap tabular-nums">
      {formatMinorUnits(minor, scale)} <span className="text-xs text-muted-foreground">{asset}</span>
    </span>
  );
}

// AccountStatus shows an account's state as a word with a dot.
export function AccountStatus({status}: {status: Account["status"]}) {
  const {t} = useTranslation("ledger");
  return <StatusBadge tone={accountTones[status]}>{t(`accounts.${status}`)}</StatusBadge>;
}

// TransactionType shows the kind of a transaction as a word with a dot.
export function TransactionType({type}: {type: Transaction["type"]}) {
  const {t} = useTranslation("ledger");
  return <StatusBadge tone={transactionTones[type]}>{t(`transactions.${type}`)}</StatusBadge>;
}

// LoadingDetail is the shape of a record's page while it loads.
export function LoadingDetail() {
  return (
    <div className="grid gap-6" aria-busy>
      <div className="grid gap-2">
        <Skeleton className="h-4 w-24" />
        <Skeleton className="h-7 w-64" />
      </div>
      <Skeleton className="h-28 w-full" />
      <Skeleton className="h-64 w-full" />
    </div>
  );
}
