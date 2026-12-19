import {useState} from "react";
import {useInfiniteQuery, useQuery} from "@tanstack/react-query";
import {Link, useParams} from "@tanstack/react-router";
import type {ColumnDef} from "@tanstack/react-table";
import type {TFunction} from "i18next";
import {useTranslation} from "react-i18next";
import {RiBillLine, RiScales3Line} from "@remixicon/react";
import {Skeleton} from "@/components/ui/skeleton";
import {ToggleGroup, ToggleGroupItem} from "@/components/ui/toggle-group";
import {DataTable} from "@/components/data/DataTable";
import {type DetailItem, DetailList} from "@/components/data/DetailList";
import {EmptyState} from "@/components/data/EmptyState";
import {Section} from "@/components/data/Section";
import {BackLink, PageHeader} from "@/components/layout/PageHeader";
import {DateTime} from "@/components/data/DateTime";
import {ProblemAlert} from "@/components/ProblemAlert";
import {canCall, useMe} from "@/api/session";
import {
  type Account,
  accountQuery,
  assetsQuery,
  balancesQuery,
  compareMinorUnits,
  ledgerQuery,
  readScale,
  type StatementEntry,
  statementQuery,
} from "./queries";
import {AccountStatus, Amount, LoadingDetail} from "./LedgerParts";
import {BalanceCard} from "./BalanceCards";
import {BalanceChart} from "./LedgerCharts";
import {AccountHolds, BalanceAtSection, EditAccountDialog, OverdraftLimitDialog} from "./AccountActions";

// buildStatementColumns are the columns of an account's statement in one asset: amounts signed by whether they raise
// the balance (the account's normal side) or lower it; the description opens the transaction.
function buildStatementColumns(
  t: TFunction<"ledger">,
  scale: number,
  normalSide: Account["normal_side"],
): ColumnDef<StatementEntry>[] {
  const readSigned = (entry: StatementEntry) =>
    entry.direction === normalSide || entry.amount.startsWith("-") ? entry.amount : `-${entry.amount}`;
  return [
    {
      accessorKey: "created_at",
      header: t("transactions.createdAt"),
      enableSorting: true,
      meta: {className: "w-36"},
      cell: ({row}) => <DateTime value={row.original.created_at} className="text-muted-foreground" />,
    },
    {
      id: "description",
      accessorFn: (entry) => entry.description ?? "",
      header: t("transactions.description"),
      enableSorting: true,
      cell: ({row}) => (
        <Link
          to="/ledger/transactions/$transactionId"
          params={{transactionId: row.original.transaction_id}}
          className="link"
        >
          {row.original.description || <span className="italic">{t("transactions.noDescription")}</span>}
        </Link>
      ),
    },
    {
      id: "direction",
      accessorFn: (entry) => entry.direction,
      header: t("transactions.amount"),
      enableSorting: true,
      sortingFn: (a, b) => compareMinorUnits(readSigned(a.original), readSigned(b.original)),
      meta: {align: "right"},
      cell: ({row}) => (
        <>
          <Amount minor={readSigned(row.original)} scale={scale} asset={row.original.asset} signed />
          <span className="sr-only"> ({t(`accounts.${row.original.direction}`)})</span>
        </>
      ),
    },
    {
      accessorKey: "balance_after",
      header: t("transactions.after"),
      meta: {align: "right"},
      cell: ({row}) => (
        <Amount
          minor={row.original.balance_after}
          scale={scale}
          asset={row.original.asset}
          className="text-muted-foreground"
        />
      ),
    },
  ];
}

function buildAccountItems(t: TFunction<"ledger">, account: Account, ledgerName: string): DetailItem[] {
  const items: DetailItem[] = [
    {label: t("accounts.id"), value: account.id, copy: account.id},
    {label: t("accounts.alias"), value: account.alias, copy: account.alias},
    {
      label: t("accounts.ledger"),
      value: (
        <Link to="/ledger/$ledgerId" params={{ledgerId: account.ledger_id}} className="link">
          {ledgerName || account.ledger_id}
        </Link>
      ),
    },
    {label: t("accounts.normalSide"), value: t(`accounts.${account.normal_side}`)},
    {
      label: t("accounts.overdraft"),
      value: account.allow_overdraft ? t("accounts.overdraftAllowed") : t("accounts.overdraftRefused"),
    },
  ];
  if (account.external_id) {
    items.push({label: t("accounts.externalId"), value: account.external_id, copy: account.external_id});
  }
  items.push({label: t("accounts.createdAt"), value: <DateTime value={account.created_at} />});
  return items;
}

// AccountPage is one account: its summary, its balances per asset and the statement of the asset picked.
export function AccountPage() {
  const {t} = useTranslation("ledger");
  const me = useMe();
  const {accountId} = useParams({from: "/console/ledger/accounts/$accountId"});
  const {data: account, error, isPending, refetch} = useQuery(accountQuery(accountId));
  const ledger = useQuery({
    ...ledgerQuery(account?.ledger_id ?? ""),
    enabled: account !== undefined && canCall(me, "kura.getLedger"),
  });
  const ledgerName = ledger.data?.name ?? "";

  if (isPending) return <LoadingDetail />;
  if (error) {
    return (
      <>
        <PageHeader back={<BackLink to="/ledger" label={t("ledgers.title")} />} title={t("accounts.title")} />
        <ProblemAlert error={error} onRetry={() => void refetch()} />
      </>
    );
  }

  return (
    <>
      <PageHeader
        back={
          <BackLink
            to="/ledger/$ledgerId"
            params={{ledgerId: account.ledger_id}}
            label={ledgerName || t("accounts.ledger")}
          />
        }
        title={account.name}
        badges={<AccountStatus status={account.status} />}
        subtitle={<span className="font-mono text-[13px]">{account.alias}</span>}
        actions={canCall(me, "kura.updateAccount") && <EditAccountDialog key={account.version} account={account} />}
      />
      <div className="grid gap-8">
        <DetailList items={buildAccountItems(t, account, ledgerName)} />
        {canCall(me, "kura.listBalances") && <BalancesSection account={account} />}
        {canCall(me, "kura.listHolds") && <AccountHoldsPart account={account} />}
      </div>
    </>
  );
}

function AccountHoldsPart({account}: {account: Account}) {
  const assets = useInfiniteQuery(assetsQuery).data?.pages.flatMap((page) => page.data) ?? [];
  return <AccountHolds account={account} assets={assets} />;
}

function BalancesSection({account}: {account: Account}) {
  const {t} = useTranslation("ledger");
  const me = useMe();
  const accountId = account.id;
  const canReadStatement = canCall(me, "kura.getStatement");
  const canSetLimit = canCall(me, "kura.setOverdraftLimit");
  const balances = useQuery(balancesQuery(accountId));
  const assets = useInfiniteQuery(assetsQuery).data?.pages.flatMap((page) => page.data) ?? [];
  const [picked, setPicked] = useState("");
  const rows = balances.data?.data ?? [];
  const codes = [...new Set(rows.map((balance) => balance.asset))];
  const asset = picked && codes.includes(picked) ? picked : (codes[0] ?? "");

  return (
    <>
      <Section title={t("accounts.balances")} description={t("accounts.balancesHint")}>
        {balances.error ? (
          <ProblemAlert error={balances.error} onRetry={() => void balances.refetch()} />
        ) : balances.isPending ? (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" aria-busy>
            <Skeleton className="h-40" />
            <Skeleton className="h-40" />
            <Skeleton className="h-40" />
          </div>
        ) : rows.length === 0 ? (
          <EmptyState
            icon={RiScales3Line}
            title={t("accounts.noBalances")}
            description={t("accounts.noBalancesHint")}
          />
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {rows.map((balance) => (
              <BalanceCard
                key={`${balance.asset}/${balance.balance_key}`}
                balance={balance}
                scale={readScale(assets, balance.asset)}
                overdraft={account.allow_overdraft}
                action={
                  account.allow_overdraft &&
                  canSetLimit && (
                    <OverdraftLimitDialog
                      key={`${balance.version}`}
                      balance={balance}
                      scale={readScale(assets, balance.asset)}
                    />
                  )
                }
              />
            ))}
          </div>
        )}
      </Section>
      {canCall(me, "kura.getBalance") && rows.length > 0 && (
        <BalanceAtSection accountId={accountId} balances={rows} assets={assets} />
      )}
      {canReadStatement && asset && (
        <Section
          title={t("accounts.statement")}
          description={t("accounts.statementHint")}
          actions={
            codes.length > 1 && (
              <ToggleGroup
                aria-label={t("accounts.statementAsset")}
                variant="outline"
                size="sm"
                value={[asset]}
                onValueChange={(value: string[]) => value[0] && setPicked(value[0])}
              >
                {codes.map((code) => (
                  <ToggleGroupItem key={code} value={code} className="font-mono">
                    {code}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            )
          }
        >
          <StatementTable
            key={asset}
            accountId={accountId}
            asset={asset}
            scale={readScale(assets, asset)}
            normalSide={account.normal_side}
          />
        </Section>
      )}
    </>
  );
}

function StatementTable({
  accountId,
  asset,
  scale,
  normalSide,
}: {
  accountId: string;
  asset: string;
  scale: number;
  normalSide: Account["normal_side"];
}) {
  const {t} = useTranslation("ledger");
  const {data, error, isPending, refetch, fetchNextPage, hasNextPage, isFetchingNextPage} = useInfiniteQuery(
    statementQuery(accountId, asset),
  );
  const entries = data?.pages.flatMap((page) => page.data) ?? [];
  return (
    <div className="flex flex-col gap-4">
      <BalanceChart entries={entries} scale={scale} asset={asset} />
      <DataTable
        label={`${t("accounts.statement")} ${asset}`}
        columns={buildStatementColumns(t, scale, normalSide)}
        data={entries}
        isPending={isPending}
        error={error}
        onRetry={() => void refetch()}
        getRowId={(entry) => entry.entry_id}
        search={{placeholder: t("accounts.statementSearch"), searchText: (entry) => entry.description ?? ""}}
        filters={[
          {
            columnId: "direction",
            label: t("transactions.direction"),
            options: (["debit", "credit"] as const).map((side) => ({value: side, label: t(`accounts.${side}`)})),
          },
        ]}
        hasNextPage={hasNextPage}
        isFetchingNextPage={isFetchingNextPage}
        fetchNextPage={fetchNextPage}
        empty={
          <EmptyState icon={RiBillLine} title={t("accounts.noEntries")} description={t("accounts.noEntriesHint")} />
        }
      />
    </div>
  );
}
