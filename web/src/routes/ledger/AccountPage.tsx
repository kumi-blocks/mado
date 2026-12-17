import {useState} from "react";
import {useInfiniteQuery, useQuery} from "@tanstack/react-query";
import {Link, useParams} from "@tanstack/react-router";
import {useTranslation} from "react-i18next";
import {ArrowLeftIcon} from "lucide-react";
import {Button} from "@/components/ui/button";
import {Card, CardContent, CardHeader, CardTitle} from "@/components/ui/card";
import {Skeleton} from "@/components/ui/skeleton";
import {Table, TableBody, TableCell, TableHead, TableHeader, TableRow} from "@/components/ui/table";
import {PageHeader} from "@/components/layout/Shell";
import {formatDate} from "@/components/Field";
import {EmptyRow, LoadMore} from "@/components/LoadMore";
import {ProblemAlert} from "@/components/ProblemAlert";
import {canCall, useMe} from "@/api/session";
import {formatMinorUnits} from "@/lib/money";
import {accountQuery, assetsQuery, balancesQuery, readScale, statementQuery} from "./queries";

export function AccountPage() {
  const {t} = useTranslation("ledger");
  const {t: tc} = useTranslation();
  const me = useMe();
  const {tenant, accountId} = useParams({from: "/t/$tenant/ledger/accounts/$accountId"});
  const {data: account, error, isPending} = useQuery(accountQuery(accountId));
  const balances = useQuery({...balancesQuery(accountId), enabled: canCall(me, "kura.listBalances")});
  const assets = useInfiniteQuery(assetsQuery).data?.pages.flatMap((page) => page.data) ?? [];
  const [picked, setPicked] = useState("");
  const rows = balances.data?.data ?? [];
  const asset = picked || rows[0]?.asset || "";

  if (isPending) return <Skeleton className="h-64 w-full" />;
  if (error) return <ProblemAlert error={error} />;

  return (
    <>
      <Button variant="ghost" size="sm" asChild className="mb-2">
        <Link to="/t/$tenant/ledger/$ledgerId" params={{tenant, ledgerId: account.ledger_id}}>
          <ArrowLeftIcon />
          {tc("actions.back")}
        </Link>
      </Button>
      <PageHeader title={account.name} subtitle={`${account.alias} · ${t(`accounts.${account.status}`)}`} />
      <div className="grid gap-6">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("accounts.balances")}</CardTitle>
          </CardHeader>
          <CardContent>
            {balances.error && <ProblemAlert error={balances.error} />}
            {rows.length === 0 && !balances.isPending ? (
              <p className="text-sm text-muted-foreground">{t("accounts.noBalances")}</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("accounts.asset")}</TableHead>
                    <TableHead>{t("accounts.balanceKey")}</TableHead>
                    <TableHead className="text-right">{t("accounts.posted")}</TableHead>
                    <TableHead className="text-right">{t("accounts.onHold")}</TableHead>
                    <TableHead className="text-right">{t("accounts.available")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((balance) => {
                    const scale = readScale(assets, balance.asset);
                    return (
                      <TableRow
                        key={`${balance.asset}/${balance.balance_key}`}
                        data-state={balance.asset === asset ? "selected" : undefined}
                        className="cursor-pointer"
                        onClick={() => setPicked(balance.asset)}
                      >
                        <TableCell className="font-mono">{balance.asset}</TableCell>
                        <TableCell className="font-mono text-xs">{balance.balance_key}</TableCell>
                        <TableCell className="text-right tabular-nums">
                          {formatMinorUnits(balance.posted, scale)}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {formatMinorUnits(balance.on_hold, scale)}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {formatMinorUnits(balance.available, scale)}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
        {asset && canCall(me, "kura.getStatement") && (
          <StatementCard accountId={accountId} asset={asset} scale={readScale(assets, asset)} />
        )}
      </div>
    </>
  );
}

function StatementCard({accountId, asset, scale}: {accountId: string; asset: string; scale: number}) {
  const {t} = useTranslation("ledger");
  const {tenant} = useParams({from: "/t/$tenant"});
  const {data, error, fetchNextPage, hasNextPage, isFetchingNextPage} = useInfiniteQuery(
    statementQuery(accountId, asset),
  );
  const entries = data?.pages.flatMap((page) => page.data) ?? [];
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{`${t("accounts.statement")} · ${asset}`}</CardTitle>
      </CardHeader>
      <CardContent>
        {error && <ProblemAlert error={error} />}
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("transactions.createdAt")}</TableHead>
              <TableHead>{t("transactions.description")}</TableHead>
              <TableHead>{t("transactions.direction")}</TableHead>
              <TableHead className="text-right">{t("transactions.amount")}</TableHead>
              <TableHead className="text-right">{t("transactions.after")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {entries.map((entry) => (
              <TableRow key={entry.entry_id}>
                <TableCell>
                  <Link
                    to="/t/$tenant/ledger/transactions/$transactionId"
                    params={{tenant, transactionId: entry.transaction_id}}
                    className="hover:underline"
                  >
                    {formatDate(entry.created_at)}
                  </Link>
                </TableCell>
                <TableCell>{entry.description}</TableCell>
                <TableCell>{t(`accounts.${entry.direction}`)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatMinorUnits(entry.amount, scale)}</TableCell>
                <TableCell className="text-right tabular-nums">
                  {formatMinorUnits(entry.balance_after, scale)}
                </TableCell>
              </TableRow>
            ))}
            {entries.length === 0 && <EmptyRow columns={5} />}
          </TableBody>
        </Table>
        <LoadMore hasMore={hasNextPage} pending={isFetchingNextPage} onLoad={() => void fetchNextPage()} />
      </CardContent>
    </Card>
  );
}
