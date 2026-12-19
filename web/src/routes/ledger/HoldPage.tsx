import {useState} from "react";
import {useInfiniteQuery, useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {Link, useNavigate, useParams} from "@tanstack/react-router";
import type {TFunction} from "i18next";
import {useTranslation} from "react-i18next";
import {RiCheckDoubleLine, RiCloseLine} from "@remixicon/react";
import {toast} from "sonner";
import {DateTime} from "@/components/data/DateTime";
import {Input} from "@/components/ui/input";
import {Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue} from "@/components/ui/select";
import {type DetailItem, DetailList} from "@/components/data/DetailList";
import {BackLink, PageHeader} from "@/components/layout/PageHeader";
import {ConfirmAction} from "@/components/ConfirmAction";
import {Field} from "@/components/Field";
import {FormDialog} from "@/components/FormDialog";
import {ProblemAlert} from "@/components/ProblemAlert";
import {StepUpNotice} from "@/components/StepUpNotice";
import {kura} from "@/api/client";
import {readData} from "@/api/problem";
import {canCall, useMe} from "@/api/session";
import {useIdempotencyKey} from "@/lib/idempotency";
import {formatMinorUnits, toMinorUnits} from "@/lib/money";
import {
  type Account,
  accountQuery,
  accountsQuery,
  assetsQuery,
  compareMinorUnits,
  type Hold,
  holdQuery,
  type Leg,
  readScale,
} from "./queries";
import {AccountLink, Amount, HoldStatus, LoadingDetail, MoneyStepUp} from "./LedgerParts";

function buildHoldItems(t: TFunction<"ledger">, hold: Hold, scale: number, accounts: Map<string, Account>) {
  const items: DetailItem[] = [
    {label: t("holds.id"), value: hold.id, copy: hold.id},
    {label: t("holds.account"), value: <AccountLink accountId={hold.account_id} accounts={accounts} />},
    {label: t("holds.amount"), value: <Amount minor={hold.amount} scale={scale} asset={hold.asset} />},
    {label: t("accounts.balanceKey"), value: hold.balance_key, mono: true},
  ];
  if (hold.status === "committed") {
    items.push({
      label: t("holds.committedAmount"),
      value: <Amount minor={hold.committed_amount} scale={scale} asset={hold.asset} />,
    });
  }
  if (hold.transaction_id) {
    items.push({
      label: t("holds.transaction"),
      mono: true,
      value: (
        <Link to="/ledger/transactions/$transactionId" params={{transactionId: hold.transaction_id}} className="link">
          {hold.transaction_id}
        </Link>
      ),
    });
  }
  if (hold.cancel_reason) items.push({label: t("holds.cancelReason"), value: t(`holds.reasons.${hold.cancel_reason}`)});
  if (hold.external_id)
    items.push({label: t("transactions.externalId"), value: hold.external_id, copy: hold.external_id});
  items.push(
    {label: t("holds.expiresAt"), value: hold.expires_at ? <DateTime value={hold.expires_at} /> : t("holds.noExpiry")},
    {label: t("holds.createdAt"), value: <DateTime value={hold.created_at} />},
  );
  if (hold.settled_at) items.push({label: t("holds.settledAt"), value: <DateTime value={hold.settled_at} />});
  return items;
}

// HoldPage is one hold: what it reserves on the account and, while it is pending, its commit into a transaction or
// its cancel back to the available balance. Both move money, so both ask for the second factor (ADR 32, 2.3).
export function HoldPage() {
  const {t} = useTranslation("ledger");
  const me = useMe();
  const queryClient = useQueryClient();
  const {holdId} = useParams({from: "/console/ledger/holds/$holdId"});
  const {data: hold, error, isPending, refetch} = useQuery(holdQuery(holdId));
  const account = useQuery({
    ...accountQuery(hold?.account_id ?? ""),
    enabled: hold !== undefined && canCall(me, "kura.getAccount"),
  });
  const assets = useInfiniteQuery(assetsQuery).data?.pages.flatMap((page) => page.data) ?? [];
  const [cancelKey, renewCancelKey] = useIdempotencyKey();
  const back = <BackLink to="/ledger/holds" label={t("holds.title")} />;

  if (isPending) return <LoadingDetail />;
  if (error) {
    return (
      <>
        <PageHeader back={back} title={t("holds.title")} />
        <ProblemAlert error={error} onRetry={() => void refetch()} />
      </>
    );
  }
  const scale = readScale(assets, hold.asset);
  const accounts = new Map(account.data ? [[account.data.id, account.data]] : []);
  const pending = hold.status === "pending";
  const canWrite = canCall(me, "kura.commitHold");

  const cancel = async () => {
    const canceled = await readData(
      kura.POST("/kura/v1/holds/{hold_id}/cancel", {
        params: {path: {hold_id: hold.id}, header: {"Idempotency-Key": cancelKey}},
      }),
    );
    renewCancelKey();
    queryClient.setQueryData(holdQuery(hold.id).queryKey, canceled);
    toast.success(t("holds.canceled"));
    await queryClient.invalidateQueries({queryKey: ["kura", "balances", hold.account_id]});
  };

  return (
    <>
      <PageHeader
        back={back}
        title={hold.description || t("holds.hold")}
        subtitle={<Amount minor={hold.amount} scale={scale} asset={hold.asset} />}
        badges={<HoldStatus status={hold.status} />}
        actions={
          pending &&
          (canWrite ? (
            <>
              {account.data && <CommitHoldDialog hold={hold} account={account.data} scale={scale} />}
              {canCall(me, "kura.cancelHold") && (
                <ConfirmAction
                  destructive
                  icon={<RiCloseLine />}
                  label={t("holds.cancel")}
                  title={t("holds.cancelTitle")}
                  description={t("holds.cancelHint", {amount: formatMinorUnits(hold.amount, scale), asset: hold.asset})}
                  stepUpOperation="kura.cancelHold"
                  onConfirm={cancel}
                />
              )}
            </>
          ) : (
            <MoneyStepUp label={t("holds.stepUp")} />
          ))
        }
      />
      <DetailList items={buildHoldItems(t, hold, scale, accounts)} />
    </>
  );
}

// buildCommitLegs moves the committed amount off the held balance, in the direction that decreases it, and onto the
// counterpart account in the other direction.
export function buildCommitLegs(hold: Hold, account: Account, counterpart: string, amount: string): Leg[] {
  const off = account.normal_side === "debit" ? "credit" : "debit";
  const onto = off === "debit" ? "credit" : "debit";
  return [
    {account_id: hold.account_id, asset: hold.asset, balance_key: hold.balance_key, direction: off, amount},
    {account_id: counterpart, asset: hold.asset, direction: onto, amount},
  ];
}

function CommitHoldDialog({hold, account, scale}: {hold: Hold; account: Account; scale: number}) {
  const {t} = useTranslation("ledger");
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [key, renewKey] = useIdempotencyKey();
  const [amount, setAmount] = useState(() => formatMinorUnits(hold.amount, scale));
  const [counterpart, setCounterpart] = useState("");
  const [description, setDescription] = useState(hold.description ?? "");
  const [errors, setErrors] = useState<{amount?: string; counterpart?: string}>({});
  const others = (
    useInfiniteQuery(accountsQuery(hold.ledger_id)).data?.pages.flatMap((page) => page.data) ?? []
  ).filter((other) => other.id !== hold.account_id);
  const commit = useMutation({
    mutationFn: (legs: Leg[]) =>
      readData(
        kura.POST("/kura/v1/holds/{hold_id}/commit", {
          params: {path: {hold_id: hold.id}, header: {"Idempotency-Key": key}},
          body: {legs, description: description.trim() || undefined},
        }),
      ),
    onSuccess: async (result) => {
      renewKey();
      setOpen(false);
      queryClient.setQueryData(holdQuery(hold.id).queryKey, result.hold);
      toast.success(t("holds.committed"));
      await queryClient.invalidateQueries({queryKey: ["kura", "balances"]});
      await navigate({to: "/ledger/transactions/$transactionId", params: {transactionId: result.transaction.id}});
    },
  });
  const submit = () => {
    const minor = toMinorUnits(amount, scale);
    const found = {
      amount:
        !minor || compareMinorUnits(minor, hold.amount) > 0
          ? t("holds.commitAmountError", {amount: formatMinorUnits(hold.amount, scale), asset: hold.asset})
          : undefined,
      counterpart: counterpart ? undefined : t("transactions.missingAccount"),
    };
    setErrors(found);
    if (!found.amount && !found.counterpart) commit.mutate(buildCommitLegs(hold, account, counterpart, minor));
  };
  return (
    <FormDialog
      label={t("holds.commit")}
      description={t("holds.commitHint")}
      icon={<RiCheckDoubleLine />}
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) commit.reset();
      }}
      pending={commit.isPending}
      error={commit.error}
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <StepUpNotice operation="kura.commitHold" />
      <Field
        id="commit-amount"
        label={t("holds.commitAmount")}
        hint={t("holds.commitAmountHint")}
        error={errors.amount}
      >
        <Input
          id="commit-amount"
          inputMode="decimal"
          className="text-right tabular-nums"
          value={amount}
          onChange={(event) => setAmount(event.target.value)}
        />
      </Field>
      <Field
        id="commit-counterpart"
        label={t("holds.counterpart")}
        hint={t("holds.counterpartHint")}
        error={errors.counterpart}
      >
        <Select
          items={others.map((other) => ({value: other.id, label: `${other.name} (${other.alias})`}))}
          value={counterpart}
          onValueChange={(value) => setCounterpart(value ?? "")}
        >
          <SelectTrigger id="commit-counterpart" className="w-full">
            <SelectValue placeholder={t("transactions.pickAccount")} />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {others.map((other) => (
                <SelectItem key={other.id} value={other.id}>
                  {`${other.name} (${other.alias})`}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </Field>
      <Field id="commit-description" label={t("transactions.description")} optional={t("form.optional")}>
        <Input
          id="commit-description"
          autoComplete="off"
          value={description}
          onChange={(event) => setDescription(event.target.value)}
        />
      </Field>
    </FormDialog>
  );
}
