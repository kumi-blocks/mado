import type {ReactNode} from "react";
import {useInfiniteQuery, useQueries} from "@tanstack/react-query";
import {Link} from "@tanstack/react-router";
import type {ColumnDef} from "@tanstack/react-table";
import type {TFunction} from "i18next";
import {useTranslation} from "react-i18next";
import {RiHourglassLine} from "@remixicon/react";
import {DataTable} from "@/components/data/DataTable";
import {EmptyState} from "@/components/data/EmptyState";
import {PageHeader} from "@/components/layout/PageHeader";
import {DateTime} from "@/components/data/DateTime";
import {canCall, useMe} from "@/api/session";
import {
  type Account,
  accountQuery,
  type Asset,
  assetsQuery,
  compareMinorUnits,
  type Hold,
  holdsQuery,
  readScale,
} from "./queries";
import {AccountLink, Amount, HoldStatus} from "./LedgerParts";

const holdStatuses: Hold["status"][] = ["pending", "committed", "canceled"];

function buildHoldColumns(
  t: TFunction<"ledger">,
  assets: Asset[],
  accounts: Map<string, Account> | undefined,
): ColumnDef<Hold>[] {
  const columns: ColumnDef<Hold>[] = [
    {
      id: "description",
      accessorFn: (hold) => hold.description ?? "",
      header: t("holds.description"),
      enableSorting: true,
      cell: ({row}) => (
        <Link to="/ledger/holds/$holdId" params={{holdId: row.original.id}} className="link">
          {row.original.description || <span className="font-normal italic">{t("holds.noDescription")}</span>}
        </Link>
      ),
    },
    {
      accessorKey: "status",
      header: t("holds.status"),
      enableSorting: true,
      cell: ({row}) => <HoldStatus status={row.original.status} />,
    },
    {
      accessorKey: "amount",
      header: t("holds.amount"),
      enableSorting: true,
      sortingFn: (a, b) => compareMinorUnits(a.original.amount, b.original.amount),
      meta: {align: "right"},
      cell: ({row}) => (
        <Amount minor={row.original.amount} scale={readScale(assets, row.original.asset)} asset={row.original.asset} />
      ),
    },
    {
      id: "expires_at",
      accessorFn: (hold) => hold.expires_at ?? "",
      header: t("holds.expiresAt"),
      enableSorting: true,
      meta: {align: "right", className: "text-muted-foreground"},
      cell: ({row}) => (row.original.expires_at ? <DateTime value={row.original.expires_at} /> : t("holds.noExpiry")),
    },
    {
      accessorKey: "created_at",
      header: t("holds.createdAt"),
      enableSorting: true,
      meta: {align: "right", className: "text-muted-foreground"},
      cell: ({row}) => <DateTime value={row.original.created_at} />,
    },
  ];
  if (accounts) {
    columns.splice(1, 0, {
      id: "account",
      accessorFn: (hold) => accounts.get(hold.account_id)?.name ?? hold.account_id,
      header: t("holds.account"),
      enableSorting: true,
      meta: {className: "max-w-64"},
      cell: ({row}) => <AccountLink accountId={row.original.account_id} accounts={accounts} />,
    });
  }
  return columns;
}

// HoldsTable lists holds newest first, of one account or of the whole tenant.
export function HoldsTable({accountId, toolbar, empty}: {accountId?: string; toolbar?: ReactNode; empty?: ReactNode}) {
  const {t} = useTranslation("ledger");
  const {data, error, isPending, refetch, fetchNextPage, hasNextPage, isFetchingNextPage} = useInfiniteQuery(
    holdsQuery(accountId),
  );
  const me = useMe();
  const assets = useInfiniteQuery(assetsQuery).data?.pages.flatMap((page) => page.data) ?? [];
  const holds = data?.pages.flatMap((page) => page.data) ?? [];
  const accountIds = accountId === undefined ? [...new Set(holds.map((hold) => hold.account_id))] : [];
  const accountResults = useQueries({
    queries: accountIds.map((id) => ({...accountQuery(id), enabled: canCall(me, "kura.getAccount")})),
  });
  const accounts = new Map<string, Account>();
  for (const result of accountResults) if (result.data) accounts.set(result.data.id, result.data);
  return (
    <DataTable
      label={t("holds.title")}
      columns={buildHoldColumns(t, assets, accountId === undefined ? accounts : undefined)}
      data={holds}
      isPending={isPending}
      error={error}
      onRetry={() => void refetch()}
      getRowId={(hold) => hold.id}
      search={{
        placeholder: t("holds.search"),
        searchText: (hold) =>
          `${hold.description ?? ""} ${hold.external_id ?? ""} ${hold.account_id} ${accounts.get(hold.account_id)?.name ?? ""}`,
      }}
      filters={[
        {
          columnId: "status",
          label: t("holds.status"),
          options: holdStatuses.map((status) => ({value: status, label: t(`holds.statuses.${status}`)})),
        },
      ]}
      toolbar={toolbar}
      hasNextPage={hasNextPage}
      isFetchingNextPage={isFetchingNextPage}
      fetchNextPage={fetchNextPage}
      empty={empty ?? <EmptyState icon={RiHourglassLine} title={t("holds.empty")} description={t("holds.emptyHint")} />}
    />
  );
}

// HoldsPage is Ledger > Holds: amounts reserved on accounts until they are committed into a transaction or
// canceled back to the available balance.
export function HoldsPage() {
  const {t} = useTranslation("ledger");
  return (
    <>
      <PageHeader title={t("holds.title")} subtitle={t("holds.subtitle")} />
      <HoldsTable />
    </>
  );
}
