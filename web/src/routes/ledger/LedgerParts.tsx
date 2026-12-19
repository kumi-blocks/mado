import {Link} from "@tanstack/react-router";
import {useTranslation} from "react-i18next";
import {RiShieldCheckLine} from "@remixicon/react";
import {Button} from "@/components/ui/button";
import {Skeleton} from "@/components/ui/skeleton";
import {StatusBadge, type Tone} from "@/components/data/StatusBadge";
import {readCurrentPath, signInAgain} from "@/api/navigation";
import {useMe} from "@/api/session";
import {formatMinorUnits} from "@/lib/money";
import type {Account, DailyClose, Hold, Holder, Route, ScheduledTransaction, Transaction} from "./queries";

const accountTones: Record<Account["status"], Tone> = {active: "success", blocked: "warning", closed: "neutral"};
const transactionTones: Record<Transaction["type"], Tone> = {
  posting: "neutral",
  hold_commit: "info",
  reversal: "warning",
  noted: "neutral",
};

const holdTones: Record<Hold["status"], Tone> = {pending: "info", committed: "success", canceled: "neutral"};
const holderTones: Record<Holder["status"], Tone> = {active: "success", inactive: "neutral"};
const routeTones: Record<Route["status"], Tone> = {active: "success", inactive: "neutral"};
const scheduledTones: Record<ScheduledTransaction["status"], Tone> = {
  scheduled: "info",
  posted: "success",
  failed: "danger",
  canceled: "neutral",
};
const closeTones: Record<DailyClose["status"], Tone> = {balanced: "success", unbalanced: "danger"};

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

export function HoldStatus({status}: {status: Hold["status"]}) {
  const {t} = useTranslation("ledger");
  return <StatusBadge tone={holdTones[status]}>{t(`holds.statuses.${status}`)}</StatusBadge>;
}

export function HolderStatus({status}: {status: Holder["status"]}) {
  const {t} = useTranslation("ledger");
  return <StatusBadge tone={holderTones[status]}>{t(`holders.statuses.${status}`)}</StatusBadge>;
}

export function RouteStatus({status}: {status: Route["status"]}) {
  const {t} = useTranslation("ledger");
  return <StatusBadge tone={routeTones[status]}>{t(`routes.statuses.${status}`)}</StatusBadge>;
}

export function ScheduledStatus({status}: {status: ScheduledTransaction["status"]}) {
  const {t} = useTranslation("ledger");
  return <StatusBadge tone={scheduledTones[status]}>{t(`scheduled.statuses.${status}`)}</StatusBadge>;
}

export function CloseStatus({status}: {status: DailyClose["status"]}) {
  const {t} = useTranslation("ledger");
  return <StatusBadge tone={closeTones[status]}>{t(`closes.statuses.${status}`)}</StatusBadge>;
}

// AccountLink opens an account by its name when the page has it, by its ID otherwise.
export function AccountLink({accountId, accounts}: {accountId: string; accounts: Map<string, Account>}) {
  const account = accounts.get(accountId);
  return (
    <Link to="/ledger/accounts/$accountId" params={{accountId}} className="text-primary hover:underline">
      {account ? (
        <span className="grid">
          <span className="font-medium">{account.name}</span>
          <span className="font-mono text-xs text-muted-foreground">{account.alias}</span>
        </span>
      ) : (
        <span className="font-mono text-xs">{accountId}</span>
      )}
    </Link>
  );
}

// MoneyStepUp stands in for an action that moves money while the session has no second factor: Kagi gives the
// money scopes only to a session signed in with one, so the person signs in again with it (ADR 16, ADR 32).
export function MoneyStepUp({label}: {label: string}) {
  const {t} = useTranslation("ledger");
  const me = useMe();
  if (me.mfa || !me.mfa_required) return null;
  return (
    <Button variant="outline" title={t("transactions.stepUpHint")} onClick={() => signInAgain(readCurrentPath())}>
      <RiShieldCheckLine />
      {label}
    </Button>
  );
}
