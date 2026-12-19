import type {ReactNode} from "react";
import {useTranslation} from "react-i18next";
import {Badge} from "@/components/ui/badge";
import {Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle} from "@/components/ui/card";
import {Separator} from "@/components/ui/separator";
import {Amount} from "@/components/data/Amount";
import type {Balance} from "./queries";

type Figures = Pick<Balance, "asset" | "posted" | "on_hold" | "available">;

function Stat({label, children}: {label: string; children: ReactNode}) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="truncate">{children}</dd>
    </div>
  );
}

// BalanceFigures shows a balance's available, posted and on-hold amounts side by side.
export function BalanceFigures({balance, scale}: {balance: Figures; scale: number}) {
  const {t} = useTranslation("ledger");
  return (
    <dl className="grid grid-cols-3 gap-4">
      <Stat label={t("accounts.available")}>
        <Amount minor={balance.available} scale={scale} asset={balance.asset} className="text-lg font-semibold" />
      </Stat>
      <Stat label={t("accounts.posted")}>
        <Amount minor={balance.posted} scale={scale} asset={balance.asset} className="text-lg" />
      </Stat>
      <Stat label={t("accounts.onHold")}>
        <Amount minor={balance.on_hold} scale={scale} asset={balance.asset} className="text-lg" />
      </Stat>
    </dl>
  );
}

interface BalanceCardProps {
  balance: Balance;
  scale: number;
  overdraft: boolean;
  action?: ReactNode;
}

// BalanceCard is one balance of an account: the available amount large, posted and on hold under it, and the
// overdraft limit when the account allows overdraft.
export function BalanceCard({balance, scale, overdraft, action}: BalanceCardProps) {
  const {t} = useTranslation("ledger");
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <span className="font-mono">{balance.asset}</span>
          {balance.balance_key !== "default" && (
            <Badge variant="outline" className="font-mono">
              {balance.balance_key}
            </Badge>
          )}
        </CardTitle>
        <CardDescription>{t("accounts.available")}</CardDescription>
        {action && <CardAction>{action}</CardAction>}
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <Amount
          minor={balance.available}
          scale={scale}
          asset={balance.asset}
          className="text-2xl font-semibold tracking-tight"
        />
        <Separator />
        <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
          <Stat label={t("accounts.posted")}>
            <Amount minor={balance.posted} scale={scale} asset={balance.asset} />
          </Stat>
          <Stat label={t("accounts.onHold")}>
            <Amount minor={balance.on_hold} scale={scale} asset={balance.asset} />
          </Stat>
          {overdraft && (
            <Stat label={t("accounts.overdraftLimit")}>
              {balance.overdraft_limit === undefined ? (
                <span className="text-[13px] text-muted-foreground">{t("accounts.noLimit")}</span>
              ) : (
                <Amount minor={balance.overdraft_limit} scale={scale} asset={balance.asset} />
              )}
            </Stat>
          )}
        </dl>
      </CardContent>
    </Card>
  );
}
