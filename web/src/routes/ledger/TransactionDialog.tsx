import {useState} from "react";
import {useInfiniteQuery, useMutation, useQueryClient} from "@tanstack/react-query";
import {useNavigate} from "@tanstack/react-router";
import {useTranslation} from "react-i18next";
import {Trash2Icon} from "lucide-react";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {Select, SelectContent, SelectItem, SelectTrigger, SelectValue} from "@/components/ui/select";
import {Field} from "@/components/Field";
import {FormDialog} from "@/components/FormDialog";
import {notifyProblem} from "@/components/ProblemAlert";
import {kura} from "@/api/client";
import {readData} from "@/api/problem";
import {useMe} from "@/api/session";
import {useIdempotencyKey} from "@/lib/idempotency";
import {useKeepDraft, useRestoredDraft} from "@/lib/draft";
import {toMinorUnits} from "@/lib/money";
import {type Account, type Asset, accountsQuery, assetsQuery, type Leg, readScale} from "./queries";
import {showCreated} from "@/lib/projection";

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

export function TransactionDialog({ledgerId}: {ledgerId: string}) {
  const {t} = useTranslation("ledger");
  const {t: tc} = useTranslation();
  const me = useMe();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const draftKey = `transaction:${ledgerId}`;
  const restored = useRestoredDraft(draftKey, isTransactionDraft);
  const [open, setOpen] = useState<boolean>(restored?.open ?? false);
  const [key, renewKey] = useIdempotencyKey(restored?.key);
  const [description, setDescription] = useState(restored?.description ?? "");
  const [drafts, setDrafts] = useState(() => restoreLegs(restored?.legs) ?? [buildLeg("debit"), buildLeg("credit")]);
  const [checked, setChecked] = useState<LegCheck | null>(null);
  useKeepDraft(draftKey, {open, key, description, legs: drafts} satisfies TransactionDraft);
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
    onError: (error) => notifyProblem(error, tc),
  });

  const update = (id: number, change: Partial<LegDraft>) =>
    setDrafts((current) => current.map((draft) => (draft.id === id ? {...draft, ...change} : draft)));

  const submit = () => {
    const result = checkLegs(drafts, assets);
    setChecked(result);
    if (result.invalid.length === 0 && result.unbalanced.length === 0) {
      post.mutate(result.legs);
    }
  };

  return (
    <FormDialog
      wide
      label={t("transactions.new")}
      description={
        me.mfa || !me.mfa_required
          ? t("transactions.newHint")
          : `${t("transactions.newHint")} ${t("transactions.mfaNeeded")}`
      }
      open={open}
      onOpenChange={setOpen}
      pending={post.isPending}
      submitLabel={t("transactions.new")}
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <Field id="tx-description" label={t("transactions.description")}>
        <Input id="tx-description" value={description} onChange={(event) => setDescription(event.target.value)} />
      </Field>
      <div className="grid gap-2">
        {drafts.map((draft, index) => (
          <LegRow
            key={draft.id}
            index={index}
            draft={draft}
            accounts={accounts}
            assets={assets}
            invalid={checked?.invalid.includes(draft.id) ?? false}
            canRemove={drafts.length > 2}
            onChange={(change) => update(draft.id, change)}
            onRemove={() => setDrafts((current) => current.filter((leg) => leg.id !== draft.id))}
          />
        ))}
        <div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setDrafts((current) => [...current, buildLeg("debit")])}
          >
            {t("transactions.addLeg")}
          </Button>
        </div>
        {checked?.unbalanced.map((asset) => (
          <p key={asset} role="alert" className="text-sm text-destructive">
            {t("transactions.unbalanced", {asset})}
          </p>
        ))}
      </div>
    </FormDialog>
  );
}

interface LegRowProps {
  index: number;
  draft: LegDraft;
  accounts: Account[];
  assets: Asset[];
  invalid: boolean;
  canRemove: boolean;
  onChange: (change: Partial<LegDraft>) => void;
  onRemove: () => void;
}

function LegRow({index, draft, accounts, assets, invalid, canRemove, onChange, onRemove}: LegRowProps) {
  const {t} = useTranslation("ledger");
  const prefix = `leg-${index}`;
  return (
    <fieldset
      aria-invalid={invalid}
      className="grid grid-cols-[2fr_1fr_1fr_1fr_auto] items-end gap-2 rounded-md border p-2 aria-invalid:border-destructive"
    >
      <legend className="sr-only">{`${t("transactions.entries")} ${index + 1}`}</legend>
      <Field id={`${prefix}-account`} label={t("transactions.account")}>
        <Select value={draft.accountId} onValueChange={(accountId) => onChange({accountId})}>
          <SelectTrigger id={`${prefix}-account`} className="w-full">
            <SelectValue placeholder={t("transactions.pickAccount")} />
          </SelectTrigger>
          <SelectContent>
            {accounts.map((account) => (
              <SelectItem key={account.id} value={account.id}>
                {`${account.name} (${account.alias})`}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field id={`${prefix}-asset`} label={t("transactions.asset")}>
        <Select value={draft.asset} onValueChange={(asset) => onChange({asset})}>
          <SelectTrigger id={`${prefix}-asset`} className="w-full">
            <SelectValue placeholder={t("transactions.pickAsset")} />
          </SelectTrigger>
          <SelectContent>
            {assets.map((asset) => (
              <SelectItem key={asset.code} value={asset.code}>
                {asset.code}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field id={`${prefix}-direction`} label={t("transactions.direction")}>
        <Select
          value={draft.direction}
          onValueChange={(direction) => onChange({direction: direction === "credit" ? "credit" : "debit"})}
        >
          <SelectTrigger id={`${prefix}-direction`} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="debit">{t("accounts.debit")}</SelectItem>
            <SelectItem value="credit">{t("accounts.credit")}</SelectItem>
          </SelectContent>
        </Select>
      </Field>
      <Field id={`${prefix}-amount`} label={t("transactions.amount")}>
        <Input
          id={`${prefix}-amount`}
          inputMode="decimal"
          value={draft.amount}
          onChange={(event) => onChange({amount: event.target.value})}
        />
      </Field>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={t("transactions.removeLeg")}
        disabled={!canRemove}
        onClick={onRemove}
      >
        <Trash2Icon />
      </Button>
    </fieldset>
  );
}
