import {useInfiniteQuery, useQuery, useQueryClient} from "@tanstack/react-query";
import {Link, useParams} from "@tanstack/react-router";
import type {ColumnDef} from "@tanstack/react-table";
import type {TFunction} from "i18next";
import {useTranslation} from "react-i18next";
import {RiCloseLine} from "@remixicon/react";
import {toast} from "sonner";
import {DateTime} from "@/components/data/DateTime";
import {DataTable} from "@/components/data/DataTable";
import {EmptyState} from "@/components/data/EmptyState";
import {type DetailItem, DetailList} from "@/components/data/DetailList";
import {Section} from "@/components/data/Section";
import {BackLink, PageHeader} from "@/components/layout/PageHeader";
import {ConfirmAction} from "@/components/ConfirmAction";
import {formatDate} from "@/components/Field";
import {ProblemAlert} from "@/components/ProblemAlert";
import {kura} from "@/api/client";
import {readData} from "@/api/problem";
import {canCall, useMe} from "@/api/session";
import {useIdempotencyKey} from "@/lib/idempotency";
import {
  type Account,
  accountsQuery,
  type Asset,
  assetsQuery,
  type Leg,
  readScale,
  type ScheduledTransaction,
  scheduledTransactionQuery,
} from "./queries";
import {AccountLink, Amount, LoadingDetail, MoneyStepUp, ScheduledStatus} from "./LedgerParts";

function buildItems(t: TFunction<"ledger">, scheduled: ScheduledTransaction): DetailItem[] {
  const items: DetailItem[] = [
    {label: t("scheduled.id"), value: scheduled.id, copy: scheduled.id},
    {label: t("scheduled.executeAt"), value: <DateTime value={scheduled.execute_at} />},
  ];
  if (scheduled.route_code) {
    items.push({
      label: t("scheduled.through"),
      value: (
        <Link
          to="/ledger/$ledgerId/routes/$routeCode"
          params={{ledgerId: scheduled.ledger_id, routeCode: scheduled.route_code}}
          className="font-mono link"
        >
          {`${scheduled.route_code} v${scheduled.route_version ?? ""}`}
        </Link>
      ),
    });
  }
  if (scheduled.executed_at)
    items.push({label: t("scheduled.executedAt"), value: <DateTime value={scheduled.executed_at} />});
  if (scheduled.canceled_at)
    items.push({label: t("scheduled.canceledAt"), value: <DateTime value={scheduled.canceled_at} />});
  if (scheduled.transaction_id) {
    items.push({
      label: t("scheduled.transaction"),
      mono: true,
      value: (
        <Link
          to="/ledger/transactions/$transactionId"
          params={{transactionId: scheduled.transaction_id}}
          className="link"
        >
          {scheduled.transaction_id}
        </Link>
      ),
    });
  }
  if (scheduled.failure) {
    items.push({
      label: t("scheduled.failure"),
      value: `${scheduled.failure.code}${scheduled.failure.detail ? `: ${scheduled.failure.detail}` : ""}`,
    });
  }
  if (scheduled.external_id) {
    items.push({label: t("transactions.externalId"), value: scheduled.external_id, copy: scheduled.external_id});
  }
  items.push({label: t("transactions.createdAt"), value: <DateTime value={scheduled.created_at} />});
  return items;
}

function buildLegColumns(t: TFunction<"ledger">, assets: Asset[], accounts: Map<string, Account>): ColumnDef<Leg>[] {
  return [
    {
      id: "account",
      header: t("transactions.account"),
      cell: ({row}) => <AccountLink accountId={row.original.account_id} accounts={accounts} />,
    },
    {accessorKey: "asset", header: t("transactions.asset"), meta: {mono: true}},
    {
      accessorKey: "direction",
      header: t("transactions.direction"),
      cell: ({row}) => t(`accounts.${row.original.direction}`),
    },
    {
      accessorKey: "amount",
      header: t("transactions.amount"),
      meta: {align: "right"},
      cell: ({row}) => (
        <Amount minor={row.original.amount} scale={readScale(assets, row.original.asset)} asset={row.original.asset} />
      ),
    },
  ];
}

// ScheduledTransactionPage is one scheduled transaction: what it will post and when, and its cancel while it waits.
export function ScheduledTransactionPage() {
  const {t} = useTranslation("ledger");
  const me = useMe();
  const queryClient = useQueryClient();
  const {scheduledId} = useParams({from: "/console/ledger/scheduled/$scheduledId"});
  const {data: scheduled, error, isPending, refetch} = useQuery(scheduledTransactionQuery(scheduledId));
  const accountList =
    useInfiniteQuery({
      ...accountsQuery(scheduled?.ledger_id ?? ""),
      enabled: scheduled !== undefined,
    }).data?.pages.flatMap((page) => page.data) ?? [];
  const assets = useInfiniteQuery(assetsQuery).data?.pages.flatMap((page) => page.data) ?? [];
  const [key, renewKey] = useIdempotencyKey();
  if (isPending) return <LoadingDetail />;
  const back = scheduled ? (
    <BackLink to="/ledger/$ledgerId" params={{ledgerId: scheduled.ledger_id}} label={t("scheduled.title")} />
  ) : (
    <BackLink to="/ledger" label={t("ledgers.title")} />
  );
  if (error) {
    return (
      <>
        <PageHeader back={back} title={t("scheduled.title")} />
        <ProblemAlert error={error} onRetry={() => void refetch()} />
      </>
    );
  }
  const accounts = new Map(accountList.map((account) => [account.id, account]));
  const cancel = async () => {
    const canceled = await readData(
      kura.POST("/kura/v1/scheduled-transactions/{scheduled_transaction_id}/cancel", {
        params: {path: {scheduled_transaction_id: scheduled.id}, header: {"Idempotency-Key": key}},
      }),
    );
    renewKey();
    queryClient.setQueryData(scheduledTransactionQuery(scheduled.id).queryKey, canceled);
    toast.success(t("scheduled.canceled"));
    await queryClient.invalidateQueries({queryKey: ["kura", "scheduled", {ledgerId: scheduled.ledger_id}]});
  };
  const waiting = scheduled.status === "scheduled";
  return (
    <>
      <PageHeader
        back={back}
        title={scheduled.description || t("scheduled.one")}
        subtitle={t("scheduled.subtitle", {at: formatDate(scheduled.execute_at)})}
        badges={<ScheduledStatus status={scheduled.status} />}
        actions={
          waiting &&
          (canCall(me, "kura.cancelScheduledTransaction") ? (
            <ConfirmAction
              destructive
              icon={<RiCloseLine />}
              label={t("scheduled.cancel")}
              title={t("scheduled.cancelTitle")}
              description={t("scheduled.cancelHint")}
              stepUpOperation="kura.cancelScheduledTransaction"
              onConfirm={cancel}
            />
          ) : (
            <MoneyStepUp label={t("scheduled.stepUp")} />
          ))
        }
      />
      <div className="grid gap-8">
        <DetailList items={buildItems(t, scheduled)} />
        {scheduled.legs && scheduled.legs.length > 0 && (
          <Section title={t("transactions.legs")}>
            <DataTable
              label={t("transactions.legs")}
              columns={buildLegColumns(t, assets, accounts)}
              data={scheduled.legs}
              isPending={false}
              getRowId={(leg) => `${leg.account_id}/${leg.asset}/${leg.direction}/${leg.amount}`}
              empty={<EmptyState icon={RiCloseLine} title={t("transactions.noEntries")} />}
            />
          </Section>
        )}
      </div>
    </>
  );
}
