import {useInfiniteQuery, useQuery} from "@tanstack/react-query";
import {useParams} from "@tanstack/react-router";
import type {ColumnDef} from "@tanstack/react-table";
import type {TFunction} from "i18next";
import {useTranslation} from "react-i18next";
import {RiScales3Line} from "@remixicon/react";
import {DateTime} from "@/components/data/DateTime";
import {Alert, AlertDescription, AlertTitle} from "@/components/ui/alert";
import {DataTable} from "@/components/data/DataTable";
import {DetailList} from "@/components/data/DetailList";
import {EmptyState} from "@/components/data/EmptyState";
import {Section} from "@/components/data/Section";
import {BackLink, PageHeader} from "@/components/layout/PageHeader";
import {formatDate} from "@/components/Field";
import {ProblemAlert} from "@/components/ProblemAlert";
import {
  type Account,
  accountsQuery,
  type Asset,
  assetsQuery,
  closeBalancesQuery,
  closeQuery,
  type DailyClose,
  type DailyCloseBalance,
  readScale,
} from "./queries";
import {AccountLink, Amount, CloseStatus, LoadingDetail} from "./LedgerParts";

type CloseAsset = DailyClose["assets"][number];

function buildAssetColumns(t: TFunction<"ledger">, assets: Asset[]): ColumnDef<CloseAsset>[] {
  const money = (
    field: "debits" | "credits" | "noted_debits" | "noted_credits",
    header: string,
  ): ColumnDef<CloseAsset> => ({
    accessorKey: field,
    header,
    meta: {align: "right"},
    cell: ({row}) => (
      <Amount minor={row.original[field]} scale={readScale(assets, row.original.asset)} asset={row.original.asset} />
    ),
  });
  return [
    {accessorKey: "asset", header: t("transactions.asset"), meta: {mono: true}},
    money("debits", t("transactions.debits")),
    money("credits", t("transactions.credits")),
    money("noted_debits", t("closes.notedDebits")),
    money("noted_credits", t("closes.notedCredits")),
    {accessorKey: "entries_count", header: t("closes.entries"), meta: {align: "right"}},
  ];
}

function buildBalanceColumns(
  t: TFunction<"ledger">,
  assets: Asset[],
  accounts: Map<string, Account>,
): ColumnDef<DailyCloseBalance>[] {
  const money = (
    field: "opening_posted" | "debits" | "credits" | "closing_posted" | "closing_on_hold",
    header: string,
  ): ColumnDef<DailyCloseBalance> => ({
    accessorKey: field,
    header,
    meta: {align: "right"},
    cell: ({row}) => (
      <Amount minor={row.original[field]} scale={readScale(assets, row.original.asset)} asset={row.original.asset} />
    ),
  });
  return [
    {
      accessorKey: "account_id",
      header: t("transactions.account"),
      cell: ({row}) => <AccountLink accountId={row.original.account_id} accounts={accounts} />,
    },
    {
      id: "balance",
      accessorFn: (balance) => `${balance.asset}/${balance.balance_key}`,
      header: t("accounts.balanceKey"),
      meta: {mono: true},
    },
    money("opening_posted", t("closes.opening")),
    money("debits", t("transactions.debits")),
    money("credits", t("transactions.credits")),
    money("closing_posted", t("closes.closing")),
    money("closing_on_hold", t("accounts.onHold")),
  ];
}

// DailyClosePage is one day of a ledger: its totals per asset, every balance that moved, and the checks Kura ran.
export function DailyClosePage() {
  const {t} = useTranslation("ledger");
  const {ledgerId, day} = useParams({from: "/console/ledger/$ledgerId/closes/$day"});
  const {data: close, error, isPending, refetch} = useQuery(closeQuery(ledgerId, day));
  const balances = useInfiniteQuery(closeBalancesQuery(ledgerId, day));
  const assets = useInfiniteQuery(assetsQuery).data?.pages.flatMap((page) => page.data) ?? [];
  const accountList = useInfiniteQuery(accountsQuery(ledgerId)).data?.pages.flatMap((page) => page.data) ?? [];
  const accounts = new Map(accountList.map((account) => [account.id, account]));
  const back = <BackLink to="/ledger/$ledgerId" params={{ledgerId}} label={t("closes.title")} />;
  if (isPending) return <LoadingDetail />;
  if (error) {
    return (
      <>
        <PageHeader back={back} title={t("closes.title")} />
        <ProblemAlert error={error} onRetry={() => void refetch()} />
      </>
    );
  }
  return (
    <>
      <PageHeader
        back={back}
        title={t("closes.of", {day: close.day})}
        subtitle={t("closes.window", {
          from: formatDate(close.starts_at),
          to: formatDate(close.ends_at),
          zone: close.timezone,
        })}
        badges={<CloseStatus status={close.status} />}
      />
      <div className="grid gap-8">
        {close.discrepancies.length > 0 && (
          <Alert variant="destructive">
            <AlertTitle>{t("closes.discrepancies", {count: close.discrepancies.length})}</AlertTitle>
            <AlertDescription>
              <ul className="grid gap-1">
                {close.discrepancies.map((discrepancy, index) => (
                  <li key={index}>
                    {t(`closes.checks.${discrepancy.check}`)}
                    {discrepancy.asset ? ` (${discrepancy.asset})` : ""}:{" "}
                    {t("closes.expectedActual", {expected: discrepancy.expected, actual: discrepancy.actual})}
                    {discrepancy.detail ? `. ${discrepancy.detail}` : ""}
                  </li>
                ))}
              </ul>
            </AlertDescription>
          </Alert>
        )}
        <DetailList
          items={[
            {label: t("closes.transactions"), value: close.transactions_count},
            {label: t("closes.operations"), value: close.operations_count},
            {label: t("closes.balances"), value: close.balances_count},
            {label: t("closes.closedAt"), value: <DateTime value={close.closed_at} />},
          ]}
        />
        <Section title={t("closes.assets")}>
          <DataTable
            label={t("closes.assets")}
            columns={buildAssetColumns(t, assets)}
            data={close.assets}
            isPending={false}
            getRowId={(asset) => asset.asset}
            empty={<EmptyState icon={RiScales3Line} title={t("closes.noBalances")} />}
          />
        </Section>
        <Section title={t("closes.balancesTitle")} description={t("closes.balancesHint")}>
          <DataTable
            label={t("closes.balancesTitle")}
            columns={buildBalanceColumns(t, assets, accounts)}
            data={balances.data?.pages.flatMap((page) => page.data) ?? []}
            isPending={balances.isPending}
            error={balances.error}
            onRetry={() => void balances.refetch()}
            getRowId={(balance) => `${balance.account_id}/${balance.asset}/${balance.balance_key}`}
            hasNextPage={balances.hasNextPage}
            isFetchingNextPage={balances.isFetchingNextPage}
            fetchNextPage={balances.fetchNextPage}
            empty={<EmptyState icon={RiScales3Line} title={t("closes.noBalances")} />}
          />
        </Section>
      </div>
    </>
  );
}
