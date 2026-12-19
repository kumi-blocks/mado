import {useInfiniteQuery, useQuery, useQueryClient} from "@tanstack/react-query";
import {Link, useNavigate, useParams} from "@tanstack/react-router";
import type {ColumnDef} from "@tanstack/react-table";
import type {TFunction} from "i18next";
import {useTranslation} from "react-i18next";
import {RiArrowGoBackLine, RiNodeTree} from "@remixicon/react";
import {toast} from "sonner";
import {DataTable} from "@/components/data/DataTable";
import {type DetailItem, DetailList} from "@/components/data/DetailList";
import {EmptyState} from "@/components/data/EmptyState";
import {Section} from "@/components/data/Section";
import {StatusBadge} from "@/components/data/StatusBadge";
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
  compareMinorUnits,
  type Entry,
  ledgerQuery,
  readScale,
  type Transaction,
  transactionQuery,
} from "./queries";
import {Amount, LoadingDetail, TransactionType, MoneyStepUp} from "./LedgerParts";

// buildEntryColumns are the columns of a transaction's entries; the account opens the account.
function buildEntryColumns(
  t: TFunction<"ledger">,
  assets: Asset[],
  accounts: Map<string, Account>,
): ColumnDef<Entry>[] {
  const readEntryScale = (entry: Entry) => readScale(assets, entry.asset);
  return [
    {
      id: "account",
      accessorFn: (entry) => accounts.get(entry.account_id)?.name ?? entry.account_id,
      header: t("transactions.account"),
      enableSorting: true,
      cell: ({row}) => {
        const account = accounts.get(row.original.account_id);
        return (
          <Link
            to="/ledger/accounts/$accountId"
            params={{accountId: row.original.account_id}}
            className="text-primary hover:underline"
          >
            {account ? (
              <span className="grid">
                <span className="font-medium">{account.name}</span>
                <span className="font-mono text-xs text-muted-foreground">{account.alias}</span>
              </span>
            ) : (
              <span className="font-mono text-xs">{row.original.account_id}</span>
            )}
          </Link>
        );
      },
    },
    {
      accessorKey: "direction",
      header: t("transactions.direction"),
      enableSorting: true,
      cell: ({row}) => t(`accounts.${row.original.direction}`),
    },
    {
      accessorKey: "kind",
      header: t("transactions.kind"),
      cell: ({row}) =>
        row.original.kind === "fee" ? (
          <StatusBadge tone="info">{t("transactions.fee")}</StatusBadge>
        ) : (
          <span className="text-muted-foreground">{t("transactions.principal")}</span>
        ),
    },
    {
      accessorKey: "amount",
      header: t("transactions.amount"),
      enableSorting: true,
      sortingFn: (a, b) => compareMinorUnits(a.original.amount, b.original.amount),
      meta: {align: "right"},
      cell: ({row}) => (
        <Amount minor={row.original.amount} scale={readEntryScale(row.original)} asset={row.original.asset} />
      ),
    },
    {
      id: "before",
      header: t("transactions.before"),
      meta: {align: "right", className: "text-muted-foreground"},
      cell: ({row}) =>
        row.original.balance_before !== undefined && (
          <Amount minor={row.original.balance_before} scale={readEntryScale(row.original)} asset={row.original.asset} />
        ),
    },
    {
      id: "after",
      header: t("transactions.after"),
      meta: {align: "right"},
      cell: ({row}) =>
        row.original.balance_after !== undefined && (
          <Amount minor={row.original.balance_after} scale={readEntryScale(row.original)} asset={row.original.asset} />
        ),
    },
  ];
}

function buildTransactionItems(t: TFunction<"ledger">, transaction: Transaction, ledgerName: string): DetailItem[] {
  const items: DetailItem[] = [
    {label: t("transactions.id"), value: transaction.id, copy: transaction.id},
    {label: t("transactions.type"), value: <TransactionType type={transaction.type} />},
    {label: t("transactions.createdAt"), value: formatDate(transaction.created_at)},
    {
      label: t("transactions.ledger"),
      value: (
        <Link
          to="/ledger/$ledgerId"
          params={{ledgerId: transaction.ledger_id}}
          className="text-primary hover:underline"
        >
          {ledgerName || transaction.ledger_id}
        </Link>
      ),
    },
  ];
  if (transaction.external_id) {
    items.push({label: t("transactions.externalId"), value: transaction.external_id, copy: transaction.external_id});
  }
  if (transaction.reversal_of) {
    items.push({
      label: t("transactions.reversalOf"),
      mono: true,
      value: <TransactionLink transactionId={transaction.reversal_of} />,
    });
  }
  if (transaction.reversed_by) {
    items.push({
      label: t("transactions.reversedBy"),
      mono: true,
      value: <TransactionLink transactionId={transaction.reversed_by} />,
    });
  }
  return items;
}

// TransactionPage is one posted transaction: its summary, what it moved on each account, and its reversal.
export function TransactionPage() {
  const {t} = useTranslation("ledger");
  const me = useMe();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const {transactionId} = useParams({from: "/console/ledger/transactions/$transactionId"});
  const {data: transaction, error, isPending, refetch} = useQuery(transactionQuery(transactionId));
  const ledgerId = transaction?.ledger_id ?? "";
  const ledger = useQuery({...ledgerQuery(ledgerId), enabled: ledgerId !== "" && canCall(me, "kura.getLedger")});
  const accountPages = useInfiniteQuery({
    ...accountsQuery(ledgerId),
    enabled: ledgerId !== "" && canCall(me, "kura.listAccounts"),
  });
  const assets = useInfiniteQuery(assetsQuery).data?.pages.flatMap((page) => page.data) ?? [];
  const accounts = new Map(
    (accountPages.data?.pages.flatMap((page) => page.data) ?? []).map((account) => [account.id, account]),
  );
  const [key, renewKey] = useIdempotencyKey();
  const ledgerName = ledger.data?.name ?? "";

  const reverse = async () => {
    const reversal = await readData(
      kura.POST("/kura/v1/transactions/{transaction_id}/reversal", {
        params: {path: {transaction_id: transactionId}, header: {"Idempotency-Key": key}},
        body: {},
      }),
    );
    renewKey();
    toast.success(t("transactions.reversed"));
    await queryClient.invalidateQueries({queryKey: ["kura"]});
    await navigate({to: "/ledger/transactions/$transactionId", params: {transactionId: reversal.id}});
  };

  if (isPending) return <LoadingDetail />;
  if (error) {
    return (
      <>
        <PageHeader back={<BackLink to="/ledger" label={t("ledgers.title")} />} title={t("transactions.title")} />
        <ProblemAlert error={error} onRetry={() => void refetch()} />
      </>
    );
  }
  const reversibleType = transaction.type !== "reversal" && transaction.type !== "noted" && !transaction.reversed_by;
  const reversible = reversibleType && canCall(me, "kura.reverseTransaction");

  return (
    <>
      <PageHeader
        back={
          <BackLink
            to="/ledger/$ledgerId"
            params={{ledgerId: transaction.ledger_id}}
            label={ledgerName || t("transactions.ledger")}
          />
        }
        title={transaction.description || t(`transactions.${transaction.type}`)}
        badges={
          <>
            <TransactionType type={transaction.type} />
            {transaction.reversed_by && <StatusBadge tone="warning">{t("transactions.reversedBadge")}</StatusBadge>}
          </>
        }
        subtitle={formatDate(transaction.created_at)}
        actions={
          reversible ? (
            <ConfirmAction
              destructive
              icon={<RiArrowGoBackLine />}
              label={t("transactions.reverse")}
              title={t("transactions.reverseTitle")}
              description={t("transactions.reverseConfirm")}
              stepUpOperation="kura.reverseTransaction"
              onConfirm={reverse}
            />
          ) : (
            reversibleType && <MoneyStepUp label={t("transactions.reverseStepUp")} />
          )
        }
      />
      <div className="grid gap-8">
        <DetailList items={buildTransactionItems(t, transaction, ledgerName)} />
        <Section title={t("transactions.entries")} description={t("transactions.entriesHint")}>
          <DataTable
            label={t("transactions.entries")}
            columns={buildEntryColumns(t, assets, accounts)}
            data={transaction.entries}
            isPending={false}
            empty={<EmptyState icon={RiNodeTree} title={t("transactions.noEntries")} />}
          />
        </Section>
      </div>
    </>
  );
}

function TransactionLink({transactionId}: {transactionId: string}) {
  return (
    <Link to="/ledger/transactions/$transactionId" params={{transactionId}} className="text-primary hover:underline">
      {transactionId}
    </Link>
  );
}
