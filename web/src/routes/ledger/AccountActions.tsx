import {useState} from "react";
import {useInfiniteQuery, useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {useNavigate} from "@tanstack/react-router";
import {Controller, useForm} from "react-hook-form";
import {zodResolver} from "@hookform/resolvers/zod";
import {z} from "zod";
import type {TFunction} from "i18next";
import {useTranslation} from "react-i18next";
import {RiAddLine, RiDashboard3Line, RiHistoryLine, RiHourglassLine, RiPencilLine} from "@remixicon/react";
import {toast} from "sonner";
import {Button} from "@/components/ui/button";
import {Field, FieldDescription, FieldError, FieldGroup, FieldLabel} from "@/components/ui/field";
import {Input} from "@/components/ui/input";
import {Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue} from "@/components/ui/select";
import {Skeleton} from "@/components/ui/skeleton";
import {DateTime} from "@/components/data/DateTime";
import {EmptyState} from "@/components/data/EmptyState";
import {Section} from "@/components/data/Section";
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
import {MoneyStepUp} from "./LedgerParts";
import {HoldsTable} from "./HoldsPage";
import {BalanceFigures} from "./BalanceCards";
import {DateTimePicker, readInstant} from "./DateTimePicker";

const accountStatuses: Account["status"][] = ["active", "blocked", "closed"];

function Optional() {
  const {t} = useTranslation("ledger");
  return <span className="font-normal text-muted-foreground">{t("form.optional")}</span>;
}

function buildEditSchema(t: TFunction<"ledger">) {
  return z.object({
    name: z.string().trim().min(1, t("holders.required")),
    status: z.enum(["active", "blocked", "closed"]),
    holderId: z.string(),
  });
}

type EditForm = z.infer<ReturnType<typeof buildEditSchema>>;

// EditAccountDialog changes what an account may change after it is created: its name, its status and its holder.
export function EditAccountDialog({account}: {account: Account}) {
  const {t} = useTranslation("ledger");
  const {t: tc} = useTranslation();
  const me = useMe();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [key, renewKey] = useIdempotencyKey();
  const defaults: EditForm = {name: account.name, status: account.status, holderId: account.holder_id ?? ""};
  const form = useForm<EditForm>({resolver: zodResolver(buildEditSchema(t)), defaultValues: defaults});
  const canPickHolder = canCall(me, "kura.listHolders");
  const holders = useInfiniteQuery({...holdersQuery, enabled: open && canPickHolder});
  const options = (holders.data?.pages.flatMap((page) => page.data) ?? []).map((holder) => ({
    value: holder.id,
    label: holder.name,
    description: holder.document,
  }));
  const save = useMutation({
    mutationFn: (body: EditForm) =>
      readData(
        kura.PATCH("/kura/v1/accounts/{account_id}", {
          params: {path: {account_id: account.id}, header: {"Idempotency-Key": key}},
          body: {
            name: body.name,
            status: body.status,
            holder_id: body.holderId && body.holderId !== account.holder_id ? body.holderId : undefined,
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
  const errors = form.formState.errors;
  const holderFixed = account.holder_id !== undefined && account.holder_id !== "";
  return (
    <FormDialog
      label={t("accounts.edit")}
      icon={<RiPencilLine />}
      triggerVariant="outline"
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) {
          save.reset();
          form.reset(defaults);
        }
      }}
      pending={save.isPending}
      error={save.error}
      submitLabel={tc("actions.save")}
      onSubmit={(event) => void form.handleSubmit((body) => save.mutate(body))(event)}
    >
      <FieldGroup>
        <Field data-invalid={errors.name ? true : undefined}>
          <FieldLabel htmlFor="account-edit-name">{t("accounts.name")}</FieldLabel>
          <Input
            id="account-edit-name"
            autoComplete="off"
            aria-invalid={errors.name ? true : undefined}
            {...form.register("name")}
          />
          <FieldError errors={[errors.name]} />
        </Field>
        <Controller
          control={form.control}
          name="status"
          render={({field}) => (
            <Field>
              <FieldLabel htmlFor="account-edit-status">{t("accounts.status")}</FieldLabel>
              <Select
                items={accountStatuses.map((known) => ({value: known, label: t(`accounts.${known}`)}))}
                value={field.value}
                onValueChange={(value) => field.onChange(accountStatuses.find((known) => known === value) ?? "active")}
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
              <FieldDescription>{t("accounts.statusHint")}</FieldDescription>
            </Field>
          )}
        />
        {canPickHolder && (
          <Controller
            control={form.control}
            name="holderId"
            render={({field}) => (
              <Field data-disabled={holderFixed || undefined}>
                <FieldLabel htmlFor="account-edit-holder">
                  {t("accounts.holder")}
                  <Optional />
                </FieldLabel>
                <SearchSelect
                  id="account-edit-holder"
                  value={field.value}
                  onChange={field.onChange}
                  options={options}
                  disabled={holderFixed}
                  placeholder={t("accounts.pickHolder")}
                  searchPlaceholder={t("holders.search")}
                  emptyText={t("holders.empty")}
                />
                <FieldDescription>
                  {holderFixed ? t("accounts.holderFixedHint") : t("accounts.holderHint")}
                </FieldDescription>
              </Field>
            )}
          />
        )}
      </FieldGroup>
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
  const schema = z.object({
    limit: z
      .string()
      .trim()
      .refine((typed) => typed === "" || toNonNegativeMinorUnits(typed, scale) !== "", t("accounts.limitError")),
  });
  const defaults = {
    limit: balance.overdraft_limit === undefined ? "" : formatMinorUnits(balance.overdraft_limit, scale),
  };
  const form = useForm<z.infer<typeof schema>>({resolver: zodResolver(schema), defaultValues: defaults});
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
  const error = form.formState.errors.limit;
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
        if (!next) {
          save.reset();
          form.reset(defaults);
        }
      }}
      pending={save.isPending}
      error={save.error}
      submitLabel={tc("actions.save")}
      onSubmit={(event) =>
        void form.handleSubmit(({limit}) =>
          save.mutate(limit === "" ? undefined : toNonNegativeMinorUnits(limit, scale)),
        )(event)
      }
    >
      <StepUpNotice operation="kura.setOverdraftLimit" />
      <Field data-invalid={error ? true : undefined}>
        <FieldLabel htmlFor="overdraft-limit">
          {t("accounts.overdraftLimit")}
          <Optional />
        </FieldLabel>
        <Input
          id="overdraft-limit"
          inputMode="decimal"
          className="text-right tabular-nums"
          aria-invalid={error ? true : undefined}
          {...form.register("limit")}
        />
        {error ? (
          <FieldError errors={[error]} />
        ) : (
          <FieldDescription>{t("accounts.overdraftLimitHint")}</FieldDescription>
        )}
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
                  <RiAddLine data-icon="inline-start" />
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

function buildHoldSchema(t: TFunction<"ledger">, assets: Asset[]) {
  return z
    .object({
      asset: z.string().min(1, t("transactions.missingAsset")),
      amount: z.string(),
      balanceKey: z.string().trim(),
      expires: z.object({day: z.date().optional(), time: z.string()}),
      description: z.string().trim(),
    })
    .superRefine((form, context) => {
      if (form.asset && toMinorUnits(form.amount, readScale(assets, form.asset)) === "") {
        context.addIssue({code: "custom", path: ["amount"], message: t("transactions.invalidAmount")});
      }
      const picked = form.expires.day !== undefined || form.expires.time !== "";
      const instant = readInstant(form.expires);
      if (picked && (instant === "" || new Date(instant) <= new Date())) {
        context.addIssue({code: "custom", path: ["expires"], message: t("holds.expiresError")});
      }
    });
}

type HoldForm = z.infer<ReturnType<typeof buildHoldSchema>>;

function startOfToday(): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

function PlaceHoldDialog({account, assets, open, onOpenChange}: PlaceHoldProps) {
  const {t} = useTranslation("ledger");
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [key, renewKey] = useIdempotencyKey();
  const defaults: HoldForm = {
    asset: assets[0]?.code ?? "",
    amount: "",
    balanceKey: "default",
    expires: {day: undefined, time: ""},
    description: "",
  };
  const form = useForm<HoldForm>({resolver: zodResolver(buildHoldSchema(t, assets)), values: defaults});
  const place = useMutation({
    mutationFn: (body: HoldForm) =>
      readData(
        kura.POST("/kura/v1/holds", {
          params: {header: {"Idempotency-Key": key}},
          body: {
            ledger_id: account.ledger_id,
            account_id: account.id,
            asset: body.asset,
            amount: toMinorUnits(body.amount, readScale(assets, body.asset)),
            balance_key: body.balanceKey || undefined,
            expires_at: readInstant(body.expires) || undefined,
            description: body.description || undefined,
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
  const errors = form.formState.errors;
  return (
    <FormDialog
      label={t("holds.new")}
      description={t("holds.newHint")}
      icon={<RiAddLine />}
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) {
          place.reset();
          form.reset(defaults);
        }
      }}
      pending={place.isPending}
      error={place.error}
      onSubmit={(event) => void form.handleSubmit((body) => place.mutate(body))(event)}
    >
      <StepUpNotice operation="kura.createHold" />
      <FieldGroup>
        <div className="grid grid-cols-[10rem_1fr] gap-4">
          <Controller
            control={form.control}
            name="asset"
            render={({field}) => (
              <Field data-invalid={errors.asset ? true : undefined}>
                <FieldLabel htmlFor="hold-asset">{t("transactions.asset")}</FieldLabel>
                <Select
                  items={assets.map((known) => ({value: known.code, label: known.code}))}
                  value={field.value}
                  onValueChange={(value) => field.onChange(value ?? "")}
                >
                  <SelectTrigger
                    id="hold-asset"
                    className="w-full font-mono"
                    aria-invalid={errors.asset ? true : undefined}
                  >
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
                <FieldError errors={[errors.asset]} />
              </Field>
            )}
          />
          <Field data-invalid={errors.amount ? true : undefined}>
            <FieldLabel htmlFor="hold-amount">{t("holds.amount")}</FieldLabel>
            <Input
              id="hold-amount"
              inputMode="decimal"
              className="text-right tabular-nums"
              aria-invalid={errors.amount ? true : undefined}
              {...form.register("amount")}
            />
            <FieldError errors={[errors.amount]} />
          </Field>
        </div>
        <Field>
          <FieldLabel htmlFor="hold-key">{t("accounts.balanceKey")}</FieldLabel>
          <Input id="hold-key" autoComplete="off" className="font-mono" {...form.register("balanceKey")} />
          <FieldDescription>{t("holds.balanceKeyHint")}</FieldDescription>
        </Field>
        <Controller
          control={form.control}
          name="expires"
          render={({field}) => (
            <Field data-invalid={errors.expires ? true : undefined}>
              <FieldLabel htmlFor="hold-expires">
                {t("holds.expiresAt")}
                <Optional />
              </FieldLabel>
              <DateTimePicker
                id="hold-expires"
                value={field.value}
                onChange={field.onChange}
                disabledDays={{before: startOfToday()}}
                invalid={errors.expires !== undefined}
              />
              {errors.expires ? (
                <FieldError>{errors.expires.message}</FieldError>
              ) : (
                <FieldDescription>{t("holds.expiresHint")}</FieldDescription>
              )}
            </Field>
          )}
        />
        <Field>
          <FieldLabel htmlFor="hold-description">
            {t("transactions.description")}
            <Optional />
          </FieldLabel>
          <Input id="hold-description" autoComplete="off" {...form.register("description")} />
        </Field>
      </FieldGroup>
    </FormDialog>
  );
}

function buildBalanceAtSchema(t: TFunction<"ledger">) {
  return z.object({
    balance: z.string().min(1),
    at: z
      .object({day: z.date().optional(), time: z.string()})
      .refine((value) => readInstant(value) !== "", t("picker.incomplete")),
  });
}

type BalanceAtForm = z.infer<ReturnType<typeof buildBalanceAtSchema>>;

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
  const [asked, setAsked] = useState({balance: "", at: ""});
  const form = useForm<BalanceAtForm>({
    resolver: zodResolver(buildBalanceAtSchema(t)),
    defaultValues: {balance: options[0] ?? "", at: {day: undefined, time: "12:00"}},
  });
  const [asset = "", balanceKey = ""] = asked.balance.split("/");
  const result = useQuery(balanceAtQuery({accountId, asset, balanceKey, at: asked.at}));
  const scale = readScale(assets, asset);
  const atError = form.formState.errors.at;
  if (options.length === 0) return null;
  return (
    <Section title={t("accounts.balanceAt")} description={t("accounts.balanceAtHint")}>
      <form
        className="flex flex-col gap-4 rounded-lg border bg-card p-4"
        noValidate
        onSubmit={(event) =>
          void form.handleSubmit((body) => setAsked({balance: body.balance, at: readInstant(body.at)}))(event)
        }
      >
        <div className="flex flex-wrap items-start gap-3">
          <Controller
            control={form.control}
            name="balance"
            render={({field}) => (
              <Field className="w-48">
                <FieldLabel htmlFor="balance-at-balance">{t("accounts.asset")}</FieldLabel>
                <Select
                  items={options.map((option) => ({value: option, label: option}))}
                  value={field.value}
                  onValueChange={(value) => value && field.onChange(value)}
                >
                  <SelectTrigger id="balance-at-balance" className="w-full font-mono">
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
            )}
          />
          <Controller
            control={form.control}
            name="at"
            render={({field}) => (
              <Field className="w-80" data-invalid={atError ? true : undefined}>
                <FieldLabel htmlFor="balance-at-instant">{t("accounts.instant")}</FieldLabel>
                <DateTimePicker
                  id="balance-at-instant"
                  value={field.value}
                  onChange={field.onChange}
                  disabledDays={{after: new Date()}}
                  invalid={atError !== undefined}
                />
                <FieldError>{atError?.message}</FieldError>
              </Field>
            )}
          />
          <Button type="submit" variant="outline" className="mt-6">
            <RiHistoryLine data-icon="inline-start" />
            {t("accounts.readBalance")}
          </Button>
        </div>
        {asked.at !== "" &&
          (result.error ? (
            <ProblemAlert error={result.error} onRetry={() => void result.refetch()} />
          ) : result.isPending ? (
            <div className="grid gap-3 sm:grid-cols-3" aria-label={t("accounts.readingBalance")} aria-busy>
              <Skeleton className="h-16" />
              <Skeleton className="h-16" />
              <Skeleton className="h-16" />
            </div>
          ) : result.data ? (
            <div className="flex flex-col gap-2">
              <BalanceFigures balance={result.data} scale={scale} />
              <p className="text-xs text-muted-foreground">
                {t("accounts.asOf")} <DateTime value={result.data.updated_at} />
              </p>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">{t("accounts.noBalanceAt")}</p>
          ))}
      </form>
    </Section>
  );
}
