import {useState} from "react";
import {useInfiniteQuery, useQuery} from "@tanstack/react-query";
import {Link, useParams} from "@tanstack/react-router";
import type {ColumnDef} from "@tanstack/react-table";
import type {TFunction} from "i18next";
import {useTranslation} from "react-i18next";
import {RiBillLine, RiScales3Line} from "@remixicon/react";
import {Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue} from "@/components/ui/select";
import {DataTable} from "@/components/data/DataTable";
import {type DetailItem, DetailList} from "@/components/data/DetailList";
import {EmptyState} from "@/components/data/EmptyState";
import {Section} from "@/components/data/Section";
import {BackLink, PageHeader} from "@/components/layout/PageHeader";
import {formatDate} from "@/components/Field";
import {ProblemAlert} from "@/components/ProblemAlert";
import {canCall, useMe} from "@/api/session";
import {
  type Account,
  accountQuery,
  type Asset,
  assetsQuery,
  type Balance,
  balancesQuery,
  compareMinorUnits,
  ledgerQuery,
  readScale,
  type StatementEntry,
  statementQuery,
} from "./queries";
import {AccountStatus, Amount, LoadingDetail} from "./LedgerParts";
import {AccountHolds, BalanceAtSection, EditAccountDialog, OverdraftLimitDialog} from "./AccountActions";

function buildMoneyColumn(
  field: "posted" | "on_hold" | "available",
  header: string,
  assets: Asset[],
): ColumnDef<Balance> {
  return {
    accessorKey: field,
    header,
    enableSorting: true,
    sortingFn: (a, b) => compareMinorUnits(a.original[field], b.original[field]),
    meta: {align: "right"},
    cell: ({row}) => (
      <Amount minor={row.original[field]} scale={readScale(assets, row.original.asset)} asset={row.original.asset} />
    ),
  };
}

// buildBalanceColumns are the columns of an account's balances, one row per asset and balance key; an account that
// allows overdraft also shows each balance's limit and, to whoever may, its change.
function buildBalanceColumns(
  t: TFunction<"ledger">,
  assets: Asset[],
  overdraft: boolean,
  canSetLimit: boolean,
): ColumnDef<Balance>[] {
  const columns: ColumnDef<Balance>[] = [
    {accessorKey: "asset", header: t("accounts.asset"), enableSorting: true, meta: {mono: true}},
    {accessorKey: "balance_key", header: t("accounts.balanceKey"), enableSorting: true, meta: {mono: true}},
    buildMoneyColumn("posted", t("accounts.posted"), assets),
    buildMoneyColumn("on_hold", t("accounts.onHold"), assets),
    buildMoneyColumn("available", t("accounts.available"), assets),
  ];
  if (!overdraft) return columns;
  columns.push({
    id: "overdraft_limit",
    header: t("accounts.overdraftLimit"),
    meta: {align: "right"},
    cell: ({row}) =>
      row.original.overdraft_limit === undefined ? (
        <span className="text-muted-foreground">{t("accounts.noLimit")}</span>
      ) : (
        <Amount
          minor={row.original.overdraft_limit}
          scale={readScale(assets, row.original.asset)}
          asset={row.original.asset}
        />
      ),
  });
  if (canSetLimit) {
    columns.push({
      id: "actions",
      header: () => <span className="sr-only">{t("accounts.actions")}</span>,
      meta: {align: "right"},
      cell: ({row}) => (
        <OverdraftLimitDialog
          key={`${row.original.version}`}
          balance={row.original}
          scale={readScale(assets, row.original.asset)}
        />
      ),
    });
  }
  return columns;
}

// buildStatementColumns are the columns of an account's statement in one asset; the date opens the transaction.
function buildStatementColumns(t: TFunction<"ledger">, scale: number): ColumnDef<StatementEntry>[] {
  return [
    {
      accessorKey: "created_at",
      header: t("transactions.createdAt"),
      enableSorting: true,
      cell: ({row}) => (
        <Link
          to="/ledger/transactions/$transactionId"
          params={{transactionId: row.original.transaction_id}}
          className="whitespace-nowrap text-primary hover:underline"
        >
          {formatDate(row.original.created_at)}
        </Link>
      ),
    },
    {
      id: "description",
      accessorFn: (entry) => entry.description ?? "",
      header: t("transactions.description"),
      enableSorting: true,
      cell: ({row}) =>
        row.original.description || <span className="text-muted-foreground">{t("transactions.noDescription")}</span>,
    },
    {
      accessorKey: "direction",
      header: t("transactions.direction"),
      enableSorting: true,
      cell: ({row}) => t(`accounts.${row.original.direction}`),
    },
    {
      accessorKey: "amount",
      header: t("transactions.amount"),
      enableSorting: true,
      sortingFn: (a, b) => compareMinorUnits(a.original.amount, b.original.amount),
      meta: {align: "right"},
      cell: ({row}) => <Amount minor={row.original.amount} scale={scale} asset={row.original.asset} />,
    },
    {
      accessorKey: "balance_after",
      header: t("transactions.after"),
      meta: {align: "right"},
      cell: ({row}) => <Amount minor={row.original.balance_after} scale={scale} asset={row.original.asset} />,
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
        <Link to="/ledger/$ledgerId" params={{ledgerId: account.ledger_id}} className="text-primary hover:underline">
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
  items.push({label: t("accounts.createdAt"), value: formatDate(account.created_at)});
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
  const balances = useQuery(balancesQuery(accountId));
  const assets = useInfiniteQuery(assetsQuery).data?.pages.flatMap((page) => page.data) ?? [];
  const [picked, setPicked] = useState("");
  const rows = balances.data?.data ?? [];
  const codes = [...new Set(rows.map((balance) => balance.asset))];
  const asset = picked && codes.includes(picked) ? picked : (codes[0] ?? "");

  return (
    <>
      <Section title={t("accounts.balances")} description={t("accounts.balancesHint")}>
        <DataTable
          label={t("accounts.balances")}
          columns={buildBalanceColumns(t, assets, account.allow_overdraft, canCall(me, "kura.setOverdraftLimit"))}
          data={rows}
          isPending={balances.isPending}
          error={balances.error}
          onRetry={() => void balances.refetch()}
          getRowId={(balance) => `${balance.asset}/${balance.balance_key}`}
          empty={
            <EmptyState
              icon={RiScales3Line}
              title={t("accounts.noBalances")}
              description={t("accounts.noBalancesHint")}
            />
          }
        />
      </Section>
      {canCall(me, "kura.getBalance") && rows.length > 0 && (
        <BalanceAtSection accountId={accountId} balances={rows} assets={assets} />
      )}
      {canReadStatement && asset && (
        <Section
          title={t("accounts.statement")}
          description={t("accounts.statementHint")}
          actions={
            <Select
              items={codes.map((code) => ({value: code, label: code}))}
              value={asset}
              onValueChange={(value) => value && setPicked(value)}
            >
              <SelectTrigger aria-label={t("accounts.statementAsset")} className="w-40 font-mono">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {codes.map((code) => (
                    <SelectItem key={code} value={code} className="font-mono">
                      {code}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          }
        >
          <StatementTable key={asset} accountId={accountId} asset={asset} scale={readScale(assets, asset)} />
        </Section>
      )}
    </>
  );
}

function StatementTable({accountId, asset, scale}: {accountId: string; asset: string; scale: number}) {
  const {t} = useTranslation("ledger");
  const {data, error, isPending, refetch, fetchNextPage, hasNextPage, isFetchingNextPage} = useInfiniteQuery(
    statementQuery(accountId, asset),
  );
  const entries = data?.pages.flatMap((page) => page.data) ?? [];
  return (
    <DataTable
      label={`${t("accounts.statement")} ${asset}`}
      columns={buildStatementColumns(t, scale)}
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
      empty={<EmptyState icon={RiBillLine} title={t("accounts.noEntries")} description={t("accounts.noEntriesHint")} />}
    />
  );
}
