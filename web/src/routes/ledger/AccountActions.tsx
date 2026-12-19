import {useState} from "react";
import {useInfiniteQuery, useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {useNavigate} from "@tanstack/react-router";
import {useTranslation} from "react-i18next";
import {RiAddLine, RiCalendarScheduleLine, RiDashboard3Line, RiHourglassLine, RiPencilLine} from "@remixicon/react";
import {toast} from "sonner";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue} from "@/components/ui/select";
import {DetailList} from "@/components/data/DetailList";
import {EmptyState} from "@/components/data/EmptyState";
import {Section} from "@/components/data/Section";
import {Field, formatDate} from "@/components/Field";
import {FormDialog} from "@/components/FormDialog";
import {SearchSelect} from "@/components/Picker";
import {ProblemAlert} from "@/components/ProblemAlert";
import {StepUpNotice} from "@/components/StepUpNotice";
import {kura} from "@/api/client";
import {readData} from "@/api/problem";
import {canCall, useMe} from "@/api/session";
import {useIdempotencyKey} from "@/lib/idempotency";
import {formatMinorUnits, toMinorUnits, toNonNegativeMinorUnits} from "@/lib/money";
import {showCreated} from "@/lib/projection";
import {
  type Account,
  accountQuery,
  type Asset,
  type Balance,
  balanceAtQuery,
  balancesQuery,
  holdersQuery,
  readScale,
} from "./queries";
import {Amount, MoneyStepUp} from "./LedgerParts";
import {HoldsTable} from "./HoldsPage";

const accountStatuses: Account["status"][] = ["active", "blocked", "closed"];

// EditAccountDialog changes what an account may change after it is created: its name, its status and its holder.
export function EditAccountDialog({account}: {account: Account}) {
  const {t} = useTranslation("ledger");
  const {t: tc} = useTranslation();
  const me = useMe();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [key, renewKey] = useIdempotencyKey();
  const [name, setName] = useState(account.name);
  const [status, setStatus] = useState(account.status);
  const [holderId, setHolderId] = useState(account.holder_id ?? "");
  const [invalid, setInvalid] = useState(false);
  const canPickHolder = canCall(me, "kura.listHolders");
  const holders = useInfiniteQuery({...holdersQuery, enabled: open && canPickHolder});
  const options = (holders.data?.pages.flatMap((page) => page.data) ?? []).map((holder) => ({
    value: holder.id,
    label: holder.name,
    description: holder.document,
  }));
  const save = useMutation({
    mutationFn: () =>
      readData(
        kura.PATCH("/kura/v1/accounts/{account_id}", {
          params: {path: {account_id: account.id}, header: {"Idempotency-Key": key}},
          body: {
            name: name.trim(),
            status,
            holder_id: holderId && holderId !== account.holder_id ? holderId : undefined,
          },
        }),
      ),
    onSuccess: async (updated) => {
      renewKey();
      setOpen(false);
      queryClient.setQueryData(accountQuery(account.id).queryKey, updated);
      toast.success(t("accounts.saved"));
      await queryClient.invalidateQueries({queryKey: ["kura", "accounts", {ledgerId: account.ledger_id}]});
    },
  });
  return (
    <FormDialog
      label={t("accounts.edit")}
      icon={<RiPencilLine />}
      triggerVariant="outline"
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) save.reset();
      }}
      pending={save.isPending}
      error={save.error}
      submitLabel={tc("actions.save")}
      onSubmit={(event) => {
        event.preventDefault();
        const empty = name.trim() === "";
        setInvalid(empty);
        if (!empty) save.mutate();
      }}
    >
      <Field id="account-edit-name" label={t("accounts.name")} error={invalid ? t("holders.required") : undefined}>
        <Input
          id="account-edit-name"
          autoComplete="off"
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </Field>
      <Field id="account-edit-status" label={t("accounts.status")} hint={t("accounts.statusHint")}>
        <Select
          items={accountStatuses.map((known) => ({value: known, label: t(`accounts.${known}`)}))}
          value={status}
          onValueChange={(value) => setStatus(accountStatuses.find((known) => known === value) ?? "active")}
        >
          <SelectTrigger id="account-edit-status" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {accountStatuses.map((known) => (
                <SelectItem key={known} value={known}>
                  {t(`accounts.${known}`)}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </Field>
      {canPickHolder && (
        <Field
          id="account-edit-holder"
          label={t("accounts.holder")}
          optional={t("form.optional")}
          hint={account.holder_id ? t("accounts.holderFixedHint") : t("accounts.holderHint")}
        >
          <SearchSelect
            id="account-edit-holder"
            value={holderId}
            onChange={setHolderId}
            options={options}
            disabled={account.holder_id !== undefined && account.holder_id !== ""}
            placeholder={t("accounts.pickHolder")}
            searchPlaceholder={t("holders.search")}
            emptyText={t("holders.empty")}
          />
        </Field>
      )}
    </FormDialog>
  );
}

// OverdraftLimitDialog sets how far below zero a balance of an account that allows overdraft may go; empty means no
// limit at all. Kagi asks for a recent second factor before it (ADR 32, point 2.3).
export function OverdraftLimitDialog({balance, scale}: {balance: Balance; scale: number}) {
  const {t} = useTranslation("ledger");
  const {t: tc} = useTranslation();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [key, renewKey] = useIdempotencyKey();
  const [limit, setLimit] = useState(
    balance.overdraft_limit === undefined ? "" : formatMinorUnits(balance.overdraft_limit, scale),
  );
  const [invalid, setInvalid] = useState(false);
  const save = useMutation({
    mutationFn: (overdraft: string | undefined) =>
      readData(
        kura.PUT("/kura/v1/accounts/{account_id}/balances/{asset}", {
          params: {
            path: {account_id: balance.account_id, asset: balance.asset},
            query: {balance_key: balance.balance_key},
            header: {"Idempotency-Key": key},
          },
          body: {overdraft_limit: overdraft},
        }),
      ),
    onSuccess: async () => {
      renewKey();
      setOpen(false);
      toast.success(t("accounts.limitSaved", {asset: balance.asset}));
      await queryClient.invalidateQueries({queryKey: balancesQuery(balance.account_id).queryKey});
    },
  });
  return (
    <FormDialog
      label={t("accounts.setLimit")}
      description={t("accounts.setLimitHint", {asset: balance.asset, key: balance.balance_key})}
      icon={<RiDashboard3Line />}
      triggerVariant="ghost"
      triggerSize="sm"
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) save.reset();
      }}
      pending={save.isPending}
      error={save.error}
      submitLabel={tc("actions.save")}
      onSubmit={(event) => {
        event.preventDefault();
        if (limit.trim() === "") {
          setInvalid(false);
          save.mutate(undefined);
          return;
        }
        const minor = toNonNegativeMinorUnits(limit, scale);
        setInvalid(minor === "");
        if (minor) save.mutate(minor);
      }}
    >
      <StepUpNotice operation="kura.setOverdraftLimit" />
      <Field
        id="overdraft-limit"
        label={t("accounts.overdraftLimit")}
        optional={t("form.optional")}
        hint={t("accounts.overdraftLimitHint")}
        error={invalid ? t("accounts.limitError") : undefined}
      >
        <Input
          id="overdraft-limit"
          inputMode="decimal"
          className="text-right tabular-nums"
          value={limit}
          onChange={(event) => setLimit(event.target.value)}
        />
      </Field>
    </FormDialog>
  );
}

// AccountHolds lists the holds of the account and places a new one, which reserves money and so asks for the
// second factor (ADR 32, point 2.3).
export function AccountHolds({account, assets}: {account: Account; assets: Asset[]}) {
  const {t} = useTranslation("ledger");
  const me = useMe();
  const [placing, setPlacing] = useState(false);
  const canPlace = canCall(me, "kura.createHold");
  const action = canPlace ? (
    <PlaceHoldDialog account={account} assets={assets} open={placing} onOpenChange={setPlacing} />
  ) : (
    <MoneyStepUp label={t("holds.stepUp")} />
  );
  return (
    <Section title={t("holds.title")} description={t("holds.accountHint")}>
      <HoldsTable
        accountId={account.id}
        toolbar={account.status === "active" && action}
        empty={
          <EmptyState
            icon={RiHourglassLine}
            title={t("holds.empty")}
            description={t("holds.emptyHint")}
            action={
              canPlace &&
              account.status === "active" && (
                <Button variant="outline" onClick={() => setPlacing(true)}>
                  <RiAddLine />
                  {t("holds.new")}
                </Button>
              )
            }
          />
        }
      />
    </Section>
  );
}

interface PlaceHoldProps {
  account: Account;
  assets: Asset[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

function readInstant(local: string): string {
  if (local === "") return "";
  const date = new Date(local);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
}

function PlaceHoldDialog({account, assets, open, onOpenChange}: PlaceHoldProps) {
  const {t} = useTranslation("ledger");
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [key, renewKey] = useIdempotencyKey();
  const [picked, setAsset] = useState("");
  const asset = picked || (assets[0]?.code ?? "");
  const [amount, setAmount] = useState("");
  const [balanceKey, setBalanceKey] = useState("default");
  const [expiresAt, setExpiresAt] = useState("");
  const [description, setDescription] = useState("");
  const [errors, setErrors] = useState<{asset?: string; amount?: string; expires?: string}>({});
  const place = useMutation({
    mutationFn: (minor: string) =>
      readData(
        kura.POST("/kura/v1/holds", {
          params: {header: {"Idempotency-Key": key}},
          body: {
            ledger_id: account.ledger_id,
            account_id: account.id,
            asset,
            amount: minor,
            balance_key: balanceKey.trim() || undefined,
            expires_at: readInstant(expiresAt) || undefined,
            description: description.trim() || undefined,
          },
        }),
      ),
    onSuccess: async (hold) => {
      renewKey();
      onOpenChange(false);
      toast.success(t("holds.placed"));
      showCreated(queryClient, ["kura", "holds", {accountId: account.id}], hold, ["kura", "holds", hold.id]);
      await queryClient.invalidateQueries({queryKey: balancesQuery(account.id).queryKey});
      await navigate({to: "/ledger/holds/$holdId", params: {holdId: hold.id}});
    },
  });
  const submit = () => {
    const minor = asset ? toMinorUnits(amount, readScale(assets, asset)) : "";
    const expires = readInstant(expiresAt);
    const found = {
      asset: asset ? undefined : t("transactions.missingAsset"),
      amount: minor ? undefined : t("transactions.invalidAmount"),
      expires: expiresAt && (!expires || new Date(expires) <= new Date()) ? t("holds.expiresError") : undefined,
    };
    setErrors(found);
    if (!found.asset && !found.amount && !found.expires) place.mutate(minor);
  };
  return (
    <FormDialog
      label={t("holds.new")}
      description={t("holds.newHint")}
      icon={<RiAddLine />}
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) place.reset();
      }}
      pending={place.isPending}
      error={place.error}
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <StepUpNotice operation="kura.createHold" />
      <div className="grid grid-cols-2 gap-4">
        <Field id="hold-asset" label={t("transactions.asset")} error={errors.asset}>
          <Select
            items={assets.map((known) => ({value: known.code, label: known.code}))}
            value={asset}
            onValueChange={(value) => setAsset(value ?? "")}
          >
            <SelectTrigger id="hold-asset" className="w-full font-mono">
              <SelectValue placeholder={t("transactions.pickAsset")} />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {assets.map((known) => (
                  <SelectItem key={known.code} value={known.code} className="font-mono">
                    {known.code}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </Field>
        <Field id="hold-amount" label={t("holds.amount")} error={errors.amount}>
          <Input
            id="hold-amount"
            inputMode="decimal"
            className="text-right tabular-nums"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
          />
        </Field>
      </div>
      <Field id="hold-key" label={t("accounts.balanceKey")} hint={t("holds.balanceKeyHint")}>
        <Input
          id="hold-key"
          autoComplete="off"
          className="font-mono"
          value={balanceKey}
          onChange={(event) => setBalanceKey(event.target.value)}
        />
      </Field>
      <Field
        id="hold-expires"
        label={t("holds.expiresAt")}
        optional={t("form.optional")}
        hint={t("holds.expiresHint")}
        error={errors.expires}
      >
        <Input
          id="hold-expires"
          type="datetime-local"
          value={expiresAt}
          onChange={(event) => setExpiresAt(event.target.value)}
        />
      </Field>
      <Field id="hold-description" label={t("transactions.description")} optional={t("form.optional")}>
        <Input
          id="hold-description"
          autoComplete="off"
          value={description}
          onChange={(event) => setDescription(event.target.value)}
        />
      </Field>
    </FormDialog>
  );
}

// BalanceAtSection reads a balance as it stood at an instant in the past, which Kura rebuilds from the entries.
export function BalanceAtSection({
  accountId,
  balances,
  assets,
}: {
  accountId: string;
  balances: Balance[];
  assets: Asset[];
}) {
  const {t} = useTranslation("ledger");
  const options = balances.map((balance) => `${balance.asset}/${balance.balance_key}`);
  const [picked, setPicked] = useState(options[0] ?? "");
  const [typed, setTyped] = useState("");
  const [asked, setAsked] = useState("");
  const [asset = "", balanceKey = ""] = picked.split("/");
  const at = readInstant(asked);
  const result = useQuery(balanceAtQuery({accountId, asset, balanceKey, at}));
  const scale = readScale(assets, asset);
  if (options.length === 0) return null;
  return (
    <Section title={t("accounts.balanceAt")} description={t("accounts.balanceAtHint")}>
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          setAsked(typed);
        }}
      >
        <Field id="balance-at-balance" label={t("accounts.asset")}>
          <Select
            items={options.map((option) => ({value: option, label: option}))}
            value={picked}
            onValueChange={(value) => value && setPicked(value)}
          >
            <SelectTrigger id="balance-at-balance" className="w-48 font-mono">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {options.map((option) => (
                  <SelectItem key={option} value={option} className="font-mono">
                    {option}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </Field>
        <Field id="balance-at-instant" label={t("accounts.instant")}>
          <Input
            id="balance-at-instant"
            type="datetime-local"
            className="w-56"
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
          />
        </Field>
        <Button type="submit" variant="outline" disabled={readInstant(typed) === ""}>
          <RiCalendarScheduleLine />
          {t("accounts.readBalance")}
        </Button>
      </form>
      {at !== "" && (
        <div className="mt-4">
          {result.error ? (
            <ProblemAlert error={result.error} onRetry={() => void result.refetch()} />
          ) : result.isPending ? (
            <p className="text-sm text-muted-foreground">{t("accounts.readingBalance")}</p>
          ) : result.data ? (
            <DetailList
              items={[
                {label: t("accounts.posted"), value: <Amount minor={result.data.posted} scale={scale} asset={asset} />},
                {
                  label: t("accounts.onHold"),
                  value: <Amount minor={result.data.on_hold} scale={scale} asset={asset} />,
                },
                {
                  label: t("accounts.available"),
                  value: <Amount minor={result.data.available} scale={scale} asset={asset} />,
                },
                {label: t("accounts.asOf"), value: formatDate(result.data.updated_at)},
              ]}
            />
          ) : (
            <p className="text-sm text-muted-foreground">{t("accounts.noBalanceAt")}</p>
          )}
        </div>
      )}
    </Section>
  );
}
