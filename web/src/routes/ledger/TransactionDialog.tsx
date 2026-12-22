import {useState} from "react";
import {useInfiniteQuery, useMutation, useQueryClient} from "@tanstack/react-query";
import {useNavigate} from "@tanstack/react-router";
import type {TFunction} from "i18next";
import {useTranslation} from "react-i18next";
import {RiAddLine, RiDeleteBinLine} from "@remixicon/react";
import {toast} from "sonner";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue} from "@/components/ui/select";
import {Field} from "@/components/Field";
import {FormDialog} from "@/components/FormDialog";
import {StepUpNotice} from "@/components/StepUpNotice";
import {StatusBadge} from "@/components/data/StatusBadge";
import {kura} from "@/api/client";
import {readData} from "@/api/problem";
import {useIdempotencyKey} from "@/lib/idempotency";
import {useKeepDraft, useRestoredDraft} from "@/lib/draft";
import {toMinorUnits} from "@/lib/money";
import {showCreated} from "@/lib/projection";
import {type Account, type Asset, accountsQuery, assetsQuery, type Leg, readScale} from "./queries";
import {Amount} from "./LedgerParts";

interface LegDraft {
  id: number;
  accountId: string;
  asset: string;
  direction: "debit" | "credit";
  amount: string;
}

export interface LegCheck {
  legs: Leg[];
  invalid: number[];
  unbalanced: string[];
}

export function checkLegs(drafts: LegDraft[], assets: Asset[]): LegCheck {
  const legs: Leg[] = [];
  const invalid: number[] = [];
  const totals = new Map<string, bigint>();
  for (const draft of drafts) {
    const amount = draft.asset ? toMinorUnits(draft.amount, readScale(assets, draft.asset)) : "";
    if (!draft.accountId || !draft.asset || !amount) {
      invalid.push(draft.id);
      continue;
    }
    legs.push({account_id: draft.accountId, asset: draft.asset, direction: draft.direction, amount});
    const signed = draft.direction === "debit" ? BigInt(amount) : -BigInt(amount);
    totals.set(draft.asset, (totals.get(draft.asset) ?? 0n) + signed);
  }
  const unbalanced = [...totals].filter(([, total]) => total !== 0n).map(([asset]) => asset);
  return {legs, invalid, unbalanced};
}

export interface AssetTotal {
  asset: string;
  debits: string;
  credits: string;
}

// sumLegs adds up the debits and the credits of each asset over the legs whose amount the asset can hold.
export function sumLegs(drafts: LegDraft[], assets: Asset[]): AssetTotal[] {
  const totals = new Map<string, {debits: bigint; credits: bigint}>();
  for (const draft of drafts) {
    if (!draft.asset) continue;
    const amount = toMinorUnits(draft.amount, readScale(assets, draft.asset));
    if (!amount) continue;
    const total = totals.get(draft.asset) ?? {debits: 0n, credits: 0n};
    if (draft.direction === "debit") total.debits += BigInt(amount);
    else total.credits += BigInt(amount);
    totals.set(draft.asset, total);
  }
  return [...totals].map(([asset, total]) => ({
    asset,
    debits: total.debits.toString(),
    credits: total.credits.toString(),
  }));
}

interface LegErrors {
  account?: string;
  asset?: string;
  amount?: string;
}

function readLegErrors(draft: LegDraft, assets: Asset[], t: TFunction<"ledger">): LegErrors {
  const amountOk = draft.asset !== "" && toMinorUnits(draft.amount, readScale(assets, draft.asset)) !== "";
  return {
    account: draft.accountId ? undefined : t("transactions.missingAccount"),
    asset: draft.asset ? undefined : t("transactions.missingAsset"),
    amount: amountOk || (!draft.asset && draft.amount.trim() !== "") ? undefined : t("transactions.invalidAmount"),
  };
}

let nextLegId = 0;

function buildLeg(direction: "debit" | "credit"): LegDraft {
  nextLegId += 1;
  return {id: nextLegId, accountId: "", asset: "", direction, amount: ""};
}

// TransactionDraft is what the dialog keeps when the step-up sends the person to sign in again: the legs, the
// description and the Idempotency-Key, so the transaction is posted once (ADR 24, section 7).
interface TransactionDraft {
  open: boolean;
  key: string;
  description: string;
  executeAt?: string;
  legs: LegDraft[];
}

function restoreLegs(legs: LegDraft[] | undefined): LegDraft[] | undefined {
  if (!legs || legs.length < 2) return undefined;
  nextLegId = Math.max(nextLegId, ...legs.map((leg) => leg.id));
  return legs;
}

function isTransactionDraft(value: unknown): value is TransactionDraft {
  return typeof value === "object" && value !== null && "legs" in value && Array.isArray(value.legs);
}

// readFutureInstant answers the ISO instant of a datetime-local value still to come, or "".
export function readFutureInstant(local: string, now = new Date()): string {
  const date = new Date(local);
  return local === "" || Number.isNaN(date.getTime()) || date <= now ? "" : date.toISOString();
}

// TransactionDialog posts a transaction now or, with scheduled, schedules it for an instant Kura posts it at.
export function TransactionDialog({ledgerId, scheduled = false}: {ledgerId: string; scheduled?: boolean}) {
  const {t} = useTranslation("ledger");
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const draftKey = `${scheduled ? "scheduled" : "transaction"}:${ledgerId}`;
  const restored = useRestoredDraft(draftKey, isTransactionDraft);
  const [open, setOpen] = useState<boolean>(restored?.open ?? false);
  const [key, renewKey] = useIdempotencyKey(restored?.key);
  const [description, setDescription] = useState(restored?.description ?? "");
  const [executeAt, setExecuteAt] = useState(restored?.executeAt ?? "");
  const [lateExecution, setLateExecution] = useState(false);
  const [drafts, setDrafts] = useState(() => restoreLegs(restored?.legs) ?? [buildLeg("debit"), buildLeg("credit")]);
  const [checked, setChecked] = useState<LegCheck | null>(null);
  useKeepDraft(draftKey, {open, key, description, executeAt, legs: drafts} satisfies TransactionDraft);
  const accounts = useInfiniteQuery(accountsQuery(ledgerId)).data?.pages.flatMap((page) => page.data) ?? [];
  const assets = useInfiniteQuery(assetsQuery).data?.pages.flatMap((page) => page.data) ?? [];

  const post = useMutation({
    mutationFn: (legs: Leg[]) =>
      readData(
        kura.POST("/kura/v1/transactions", {
          params: {header: {"Idempotency-Key": key}},
          body: {ledger_id: ledgerId, legs, description: description || undefined},
        }),
      ),
    onSuccess: async (transaction) => {
      renewKey();
      setOpen(false);
      setChecked(null);
      toast.success(t("transactions.posted"));
      showCreated(queryClient, ["kura", "transactions", {ledgerId}], transaction, [
        "kura",
        "transactions",
        transaction.id,
      ]);
      await queryClient.invalidateQueries({queryKey: ["kura", "balances"]});
      await navigate({
        to: "/ledger/transactions/$transactionId",
        params: {transactionId: transaction.id},
      });
    },
  });
  const schedule = useMutation({
    mutationFn: ({legs, at}: {legs: Leg[]; at: string}) =>
      readData(
        kura.POST("/kura/v1/scheduled-transactions", {
          params: {header: {"Idempotency-Key": key}},
          body: {ledger_id: ledgerId, legs, execute_at: at, description: description || undefined},
        }),
      ),
    onSuccess: async (created) => {
      renewKey();
      setOpen(false);
      setChecked(null);
      toast.success(t("scheduled.created"));
      showCreated(queryClient, ["kura", "scheduled", {ledgerId}], created, ["kura", "scheduled", created.id]);
      await navigate({to: "/ledger/scheduled/$scheduledId", params: {scheduledId: created.id}});
    },
  });
  const sending = scheduled ? schedule : post;
  const totals = sumLegs(drafts, assets);

  const update = (id: number, change: Partial<LegDraft>) =>
    setDrafts((current) => current.map((draft) => (draft.id === id ? {...draft, ...change} : draft)));

  const submit = () => {
    const result = checkLegs(drafts, assets);
    setChecked(result);
    const at = readFutureInstant(executeAt);
    setLateExecution(scheduled && at === "");
    if (result.invalid.length > 0 || result.unbalanced.length > 0) return;
    if (!scheduled) post.mutate(result.legs);
    else if (at) schedule.mutate({legs: result.legs, at});
  };

  return (
    <FormDialog
      wide
      label={scheduled ? t("scheduled.new") : t("transactions.new")}
      description={scheduled ? t("scheduled.newHint") : t("transactions.newHint")}
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) sending.reset();
      }}
      pending={sending.isPending}
      error={sending.error}
      submitLabel={scheduled ? t("scheduled.new") : t("transactions.new")}
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <StepUpNotice
        operation={scheduled ? "kura.createScheduledTransaction" : "kura.createTransaction"}
        keepsForm
        restored={restored?.open && !sending.isSuccess}
      />
      {scheduled && (
        <Field
          id="tx-execute-at"
          label={t("scheduled.executeAt")}
          hint={t("scheduled.executeAtHint")}
          error={lateExecution ? t("scheduled.executeAtError") : undefined}
        >
          <Input
            id="tx-execute-at"
            type="datetime-local"
            value={executeAt}
            onChange={(event) => setExecuteAt(event.target.value)}
          />
        </Field>
      )}
      <Field
        id="tx-description"
        label={t("transactions.description")}
        optional={t("form.optional")}
        hint={t("transactions.descriptionHelp")}
      >
        <Input
          id="tx-description"
          autoComplete="off"
          value={description}
          onChange={(event) => setDescription(event.target.value)}
        />
      </Field>
      <fieldset className="grid gap-2">
        <legend className="mb-2 text-[13px] font-medium">{t("transactions.legs")}</legend>
        {drafts.map((draft, index) => (
          <LegRow
            key={draft.id}
            index={index}
            draft={draft}
            accounts={accounts}
            assets={assets}
            errors={checked?.invalid.includes(draft.id) ? readLegErrors(draft, assets, t) : undefined}
            canRemove={drafts.length > 2}
            onChange={(change) => update(draft.id, change)}
            onRemove={() => setDrafts((current) => current.filter((leg) => leg.id !== draft.id))}
          />
        ))}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setDrafts((current) => [...current, buildLeg("debit")])}
          >
            <RiAddLine />
            {t("transactions.addLeg")}
          </Button>
          {totals.length > 0 && <LegTotals totals={totals} assets={assets} />}
        </div>
        {checked?.unbalanced.map((asset) => (
          <p key={asset} role="alert" className="text-sm text-destructive">
            {t("transactions.unbalanced", {asset})}
          </p>
        ))}
      </fieldset>
    </FormDialog>
  );
}

function LegTotals({totals, assets}: {totals: AssetTotal[]; assets: Asset[]}) {
  const {t} = useTranslation("ledger");
  return (
    <dl aria-label={t("transactions.totals")} className="grid gap-1 text-xs">
      {totals.map((total) => {
        const scale = readScale(assets, total.asset);
        const balanced = total.debits === total.credits;
        return (
          <div key={total.asset} className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
            <dt className="sr-only">{total.asset}</dt>
            <dd className="text-muted-foreground">
              {t("transactions.debits")} <Amount minor={total.debits} scale={scale} asset={total.asset} />
            </dd>
            <dd className="text-muted-foreground">
              {t("transactions.credits")} <Amount minor={total.credits} scale={scale} asset={total.asset} />
            </dd>
            <dd>
              <StatusBadge tone={balanced ? "success" : "warning"}>
                {balanced ? t("transactions.balanced") : t("transactions.notBalanced")}
              </StatusBadge>
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

interface LegRowProps {
  index: number;
  draft: LegDraft;
  accounts: Account[];
  assets: Asset[];
  errors?: LegErrors;
  canRemove: boolean;
  onChange: (change: Partial<LegDraft>) => void;
  onRemove: () => void;
}

function LegRow({index, draft, accounts, assets, errors, canRemove, onChange, onRemove}: LegRowProps) {
  const {t} = useTranslation("ledger");
  const prefix = `leg-${index}`;
  const invalid = errors !== undefined && Object.values(errors).some(Boolean);
  return (
    <fieldset
      aria-invalid={invalid}
      className="grid grid-cols-2 items-start gap-2 rounded-md border bg-muted/30 p-3 aria-invalid:border-destructive sm:grid-cols-[minmax(0,1.75fr)_minmax(0,1.25fr)_minmax(0,1fr)_minmax(0,1fr)_auto]"
    >
      <legend className="sr-only">{t("transactions.leg", {number: index + 1})}</legend>
      <div className="col-span-2 sm:col-span-1">
        <Field id={`${prefix}-account`} label={t("transactions.account")} error={errors?.account}>
          <Select
            items={accounts.map((account) => ({value: account.id, label: `${account.name} (${account.alias})`}))}
            value={draft.accountId}
            onValueChange={(accountId) => onChange({accountId: accountId ?? ""})}
          >
            <SelectTrigger id={`${prefix}-account`} className="w-full">
              <SelectValue placeholder={t("transactions.pickAccount")} />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {accounts.map((account) => (
                  <SelectItem key={account.id} value={account.id}>
                    {`${account.name} (${account.alias})`}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </Field>
      </div>
      <Field id={`${prefix}-asset`} label={t("transactions.asset")} error={errors?.asset}>
        <Select
          items={assets.map((asset) => ({value: asset.code, label: asset.code}))}
          value={draft.asset}
          onValueChange={(asset) => onChange({asset: asset ?? ""})}
        >
          <SelectTrigger id={`${prefix}-asset`} className="w-full">
            <SelectValue placeholder={t("transactions.pickAsset")} />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {assets.map((asset) => (
                <SelectItem key={asset.code} value={asset.code}>
                  {asset.code}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </Field>
      <Field id={`${prefix}-direction`} label={t("transactions.direction")}>
        <Select
          items={[
            {value: "debit", label: t("accounts.debit")},
            {value: "credit", label: t("accounts.credit")},
          ]}
          value={draft.direction}
          onValueChange={(direction) => onChange({direction: direction === "credit" ? "credit" : "debit"})}
        >
          <SelectTrigger id={`${prefix}-direction`} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem value="debit">{t("accounts.debit")}</SelectItem>
              <SelectItem value="credit">{t("accounts.credit")}</SelectItem>
            </SelectGroup>
          </SelectContent>
        </Select>
      </Field>
      <Field id={`${prefix}-amount`} label={t("transactions.amount")} error={errors?.amount}>
        <Input
          id={`${prefix}-amount`}
          inputMode="decimal"
          autoComplete="off"
          className="text-right tabular-nums"
          aria-invalid={errors?.amount !== undefined}
          value={draft.amount}
          onChange={(event) => onChange({amount: event.target.value})}
        />
      </Field>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={t("transactions.removeLeg", {number: index + 1})}
        title={t("transactions.removeLeg", {number: index + 1})}
        disabled={!canRemove}
        onClick={onRemove}
        className="self-end justify-self-end sm:mt-6 sm:self-start"
      >
        <RiDeleteBinLine />
      </Button>
    </fieldset>
  );
}
