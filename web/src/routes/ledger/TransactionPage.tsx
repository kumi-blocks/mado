import {useInfiniteQuery, useQuery, useQueryClient} from "@tanstack/react-query";
import {Link, useNavigate, useParams} from "@tanstack/react-router";
import {useTranslation} from "react-i18next";
import {ArrowLeftIcon, Undo2Icon} from "lucide-react";
import {toast} from "sonner";
import {Button} from "@/components/ui/button";
import {Card, CardContent} from "@/components/ui/card";
import {Skeleton} from "@/components/ui/skeleton";
import {Table, TableBody, TableCell, TableHead, TableHeader, TableRow} from "@/components/ui/table";
import {PageHeader} from "@/components/layout/Shell";
import {ConfirmAction} from "@/components/ConfirmAction";
import {formatDate} from "@/components/Field";
import {notifyProblem, ProblemAlert} from "@/components/ProblemAlert";
import {kura} from "@/api/client";
import {readData} from "@/api/problem";
import {canCall, useMe} from "@/api/session";
import {useIdempotencyKey} from "@/lib/idempotency";
import {formatMinorUnits} from "@/lib/money";
import {assetsQuery, readScale, transactionQuery} from "./queries";

export function TransactionPage() {
  const {t} = useTranslation("ledger");
  const {t: tc} = useTranslation();
  const me = useMe();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const {tenant, transactionId} = useParams({from: "/t/$tenant/ledger/transactions/$transactionId"});
  const {data: transaction, error, isPending} = useQuery(transactionQuery(transactionId));
  const assets = useInfiniteQuery(assetsQuery).data?.pages.flatMap((page) => page.data) ?? [];
  const [key, renewKey] = useIdempotencyKey();

  const reverse = async () => {
    try {
      const reversal = await readData(
        kura.POST("/kura/v1/transactions/{transaction_id}/reversal", {
          params: {path: {transaction_id: transactionId}, header: {"Idempotency-Key": key}},
          body: {},
        }),
      );
      renewKey();
      toast.success(t("transactions.reversed"));
      await queryClient.invalidateQueries({queryKey: ["kura"]});
      await navigate({
        to: "/t/$tenant/ledger/transactions/$transactionId",
        params: {tenant, transactionId: reversal.id},
      });
    } catch (failure) {
      notifyProblem(failure, tc);
      throw failure;
    }
  };

  if (isPending) return <Skeleton className="h-64 w-full" />;
  if (error) return <ProblemAlert error={error} />;
  const reversible =
    transaction.type !== "reversal" && !transaction.reversed_by && canCall(me, "kura.reverseTransaction");

  return (
    <>
      <Button variant="ghost" size="sm" asChild className="mb-2">
        <Link to="/t/$tenant/ledger/$ledgerId" params={{tenant, ledgerId: transaction.ledger_id}}>
          <ArrowLeftIcon />
          {tc("actions.back")}
        </Link>
      </Button>
      <PageHeader
        title={transaction.description || t(`transactions.${transaction.type}`)}
        subtitle={`${t(`transactions.${transaction.type}`)} · ${formatDate(transaction.created_at)}`}
        actions={
          reversible ? (
            <ConfirmAction
              destructive
              icon={<Undo2Icon />}
              label={t("transactions.reverse")}
              description={t("transactions.reverseConfirm")}
              onConfirm={reverse}
            />
          ) : undefined
        }
      />
      <div className="mb-4 flex flex-wrap gap-4 text-sm">
        {transaction.reversed_by && (
          <TransactionLink label={t("transactions.reversedBy")} transactionId={transaction.reversed_by} />
        )}
        {transaction.reversal_of && (
          <TransactionLink label={t("transactions.reversalOf")} transactionId={transaction.reversal_of} />
        )}
      </div>
      <Card>
        <CardContent className="pt-6">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("transactions.account")}</TableHead>
                <TableHead>{t("transactions.asset")}</TableHead>
                <TableHead>{t("transactions.direction")}</TableHead>
                <TableHead className="text-right">{t("transactions.amount")}</TableHead>
                <TableHead className="text-right">{t("transactions.before")}</TableHead>
                <TableHead className="text-right">{t("transactions.after")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {transaction.entries.map((entry, index) => {
                const scale = readScale(assets, entry.asset);
                return (
                  <TableRow key={`${entry.account_id}/${index}`}>
                    <TableCell>
                      <Link
                        to="/t/$tenant/ledger/accounts/$accountId"
                        params={{tenant, accountId: entry.account_id}}
                        className="font-mono text-xs hover:underline"
                      >
                        {entry.account_id}
                      </Link>
                    </TableCell>
                    <TableCell className="font-mono">{entry.asset}</TableCell>
                    <TableCell>{t(`accounts.${entry.direction}`)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatMinorUnits(entry.amount, scale)}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {entry.balance_before === undefined ? "" : formatMinorUnits(entry.balance_before, scale)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {entry.balance_after === undefined ? "" : formatMinorUnits(entry.balance_after, scale)}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </>
  );
}

function TransactionLink({label, transactionId}: {label: string; transactionId: string}) {
  const {tenant} = useParams({from: "/t/$tenant"});
  return (
    <span>
      <span className="text-muted-foreground">{label}: </span>
      <Link
        to="/t/$tenant/ledger/transactions/$transactionId"
        params={{tenant, transactionId}}
        className="font-mono text-xs hover:underline"
      >
        {transactionId}
      </Link>
    </span>
  );
}
