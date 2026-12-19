import {useState} from "react";
import {useInfiniteQuery, useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {Link, useParams} from "@tanstack/react-router";
import {Controller, useForm} from "react-hook-form";
import {zodResolver} from "@hookform/resolvers/zod";
import {z} from "zod";
import type {ColumnDef} from "@tanstack/react-table";
import type {TFunction} from "i18next";
import {useTranslation} from "react-i18next";
import {RiAddLine, RiArrowLeftRightLine, RiShieldCheckLine, RiWallet3Line} from "@remixicon/react";
import {toast} from "sonner";
import {DateTime} from "@/components/data/DateTime";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {Label} from "@/components/ui/label";
import {Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue} from "@/components/ui/select";
import {Switch} from "@/components/ui/switch";
import {Tabs, TabsContent, TabsList, TabsTrigger} from "@/components/ui/tabs";
import {DataTable, type DataTableFilter} from "@/components/data/DataTable";
import {DetailList} from "@/components/data/DetailList";
import {EmptyState} from "@/components/data/EmptyState";
import {BackLink, PageHeader} from "@/components/layout/PageHeader";
import {Field} from "@/components/Field";
import {FormDialog} from "@/components/FormDialog";
import {ProblemAlert} from "@/components/ProblemAlert";
import {kura} from "@/api/client";
import {readCurrentPath, signInAgain} from "@/api/navigation";
import {readData} from "@/api/problem";
import {canCall, useMe} from "@/api/session";
import {useIdempotencyKey} from "@/lib/idempotency";
import {showCreated} from "@/lib/projection";
import {type Account, accountsQuery, ledgerQuery, type Transaction, transactionsQuery} from "./queries";
import {AccountStatus, LoadingDetail, TransactionType} from "./LedgerParts";
import {TransactionDialog} from "./TransactionDialog";
import {VolumeChart} from "./LedgerCharts";
import {ClosesTab, RoutesTab, ScheduledTab} from "./LedgerTabs";

const transactionTypes: Transaction["type"][] = ["posting", "hold_commit", "reversal", "noted"];

// LedgerPage is one ledger: its summary, and in tabs its accounts, transactions, scheduled transactions, routes and
// daily closes, each tab shown to whoever may read it.
export function LedgerPage() {
  const {t} = useTranslation("ledger");
  const me = useMe();
  const {ledgerId} = useParams({from: "/console/ledger/$ledgerId"});
  const {data: ledger, error, isPending, refetch} = useQuery(ledgerQuery(ledgerId));
  const back = <BackLink to="/ledger" label={t("ledgers.title")} />;
  if (isPending) return <LoadingDetail />;
  if (error) {
    return (
      <>
        <PageHeader back={back} title={t("ledgers.title")} />
        <ProblemAlert error={error} onRetry={() => void refetch()} />
      </>
    );
  }
  return (
    <>
      <PageHeader back={back} title={ledger.name} subtitle={t("ledgers.subtitle")} />
      <div className="grid gap-8">
        <DetailList
          items={[
            {label: t("ledgers.id"), value: ledger.id, copy: ledger.id},
            {label: t("ledgers.timezone"), value: ledger.timezone || t("ledgers.noTimezone")},
            {label: t("ledgers.createdAt"), value: <DateTime value={ledger.created_at} />},
          ]}
        />
        <Tabs defaultValue="accounts">
          <TabsList variant="line" className="w-full justify-start overflow-x-auto overflow-y-hidden border-b">
            <TabsTrigger value="accounts" className="flex-none">
              {t("accounts.title")}
            </TabsTrigger>
            <TabsTrigger value="transactions" className="flex-none">
              {t("transactions.title")}
            </TabsTrigger>
            {canCall(me, "kura.listScheduledTransactions") && (
              <TabsTrigger value="scheduled" className="flex-none">
                {t("scheduled.title")}
              </TabsTrigger>
            )}
            {canCall(me, "kura.listRoutes") && (
              <TabsTrigger value="routes" className="flex-none">
                {t("routes.title")}
              </TabsTrigger>
            )}
            {canCall(me, "kura.listDailyCloses") && (
              <TabsTrigger value="closes" className="flex-none">
                {t("closes.title")}
              </TabsTrigger>
            )}
          </TabsList>
          <TabsContent value="accounts" className="pt-4">
            <AccountsTab ledgerId={ledgerId} />
          </TabsContent>
          <TabsContent value="transactions" className="pt-4">
            <TransactionsTab ledgerId={ledgerId} />
          </TabsContent>
          <TabsContent value="scheduled" className="pt-4">
            <ScheduledTab ledgerId={ledgerId} />
          </TabsContent>
          <TabsContent value="routes" className="pt-4">
            <RoutesTab ledgerId={ledgerId} />
          </TabsContent>
          <TabsContent value="closes" className="pt-4">
            <ClosesTab ledgerId={ledgerId} />
          </TabsContent>
        </Tabs>
      </div>
    </>
  );
}

// buildAccountColumns are the columns of a ledger's accounts; the name opens the account.
export function buildAccountColumns(t: TFunction<"ledger">): ColumnDef<Account>[] {
  return [
    {
      accessorKey: "name",
      header: t("accounts.name"),
      enableSorting: true,
      cell: ({row}) => (
        <Link to="/ledger/accounts/$accountId" params={{accountId: row.original.id}} className="link">
          {row.original.name}
        </Link>
      ),
    },
    {accessorKey: "alias", header: t("accounts.alias"), enableSorting: true, meta: {mono: true}},
    {
      accessorKey: "normal_side",
      header: t("accounts.normalSide"),
      enableSorting: true,
      cell: ({row}) => t(`accounts.${row.original.normal_side}`),
    },
    {
      accessorKey: "status",
      header: t("accounts.status"),
      enableSorting: true,
      cell: ({row}) => <AccountStatus status={row.original.status} />,
    },
    {
      accessorKey: "created_at",
      header: t("accounts.createdAt"),
      enableSorting: true,
      meta: {align: "right"},
      cell: ({row}) => <DateTime value={row.original.created_at} className="text-muted-foreground" />,
    },
  ];
}

function buildAccountFilters(t: TFunction<"ledger">): DataTableFilter[] {
  return [
    {
      columnId: "status",
      label: t("accounts.status"),
      options: (["active", "blocked", "closed"] as const).map((status) => ({
        value: status,
        label: t(`accounts.${status}`),
      })),
    },
    {
      columnId: "normal_side",
      label: t("accounts.normalSide"),
      options: (["debit", "credit"] as const).map((side) => ({value: side, label: t(`accounts.${side}`)})),
    },
  ];
}

function AccountsTab({ledgerId}: {ledgerId: string}) {
  const {t} = useTranslation("ledger");
  const me = useMe();
  const [creating, setCreating] = useState(false);
  const {data, error, isPending, refetch, fetchNextPage, hasNextPage, isFetchingNextPage} = useInfiniteQuery(
    accountsQuery(ledgerId),
  );
  const accounts = data?.pages.flatMap((page) => page.data) ?? [];
  const creatable = canCall(me, "kura.createAccount");
  return (
    <DataTable
      label={t("accounts.title")}
      columns={buildAccountColumns(t)}
      data={accounts}
      isPending={isPending}
      error={error}
      onRetry={() => void refetch()}
      getRowId={(account) => account.id}
      search={{
        placeholder: t("accounts.search"),
        searchText: (account) => `${account.name} ${account.alias} ${account.external_id ?? ""}`,
      }}
      filters={buildAccountFilters(t)}
      toolbar={creatable && <CreateAccountDialog ledgerId={ledgerId} open={creating} onOpenChange={setCreating} />}
      hasNextPage={hasNextPage}
      isFetchingNextPage={isFetchingNextPage}
      fetchNextPage={fetchNextPage}
      empty={
        <EmptyState
          icon={RiWallet3Line}
          title={t("accounts.empty")}
          description={t("accounts.emptyHint")}
          action={
            creatable && (
              <Button variant="outline" onClick={() => setCreating(true)}>
                <RiAddLine />
                {t("accounts.new")}
              </Button>
            )
          }
        />
      }
    />
  );
}

function buildAccountSchema(t: TFunction<"org">) {
  return z.object({
    name: z.string().trim().min(1, t("validation.required")),
    alias: z.string().trim().min(1, t("validation.required")),
    externalId: z.string().trim(),
    normalSide: z.enum(["debit", "credit"]),
    allowOverdraft: z.boolean(),
  });
}

type AccountForm = z.infer<ReturnType<typeof buildAccountSchema>>;

const emptyAccount: AccountForm = {name: "", alias: "", externalId: "", normalSide: "debit", allowOverdraft: false};

function CreateAccountDialog({
  ledgerId,
  open,
  onOpenChange,
}: {
  ledgerId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const {t} = useTranslation("ledger");
  const {t: tv} = useTranslation("org");
  const [key, renewKey] = useIdempotencyKey();
  const queryClient = useQueryClient();
  const form = useForm<AccountForm>({resolver: zodResolver(buildAccountSchema(tv)), defaultValues: emptyAccount});
  const create = useMutation({
    mutationFn: (body: AccountForm) =>
      readData(
        kura.POST("/kura/v1/accounts", {
          params: {header: {"Idempotency-Key": key}},
          body: {
            ledger_id: ledgerId,
            name: body.name,
            alias: body.alias,
            external_id: body.externalId || undefined,
            normal_side: body.normalSide,
            allow_overdraft: body.allowOverdraft,
          },
        }),
      ),
    onSuccess: (account) => {
      toast.success(t("accounts.created", {name: account.name}));
      onOpenChange(false);
      form.reset();
      renewKey();
      showCreated(queryClient, ["kura", "accounts", {ledgerId}], account, ["kura", "accounts", account.id]);
    },
  });
  const errors = form.formState.errors;

  return (
    <FormDialog
      label={t("accounts.new")}
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) create.reset();
      }}
      pending={create.isPending}
      error={create.error}
      onSubmit={(event) => void form.handleSubmit((body) => create.mutate(body))(event)}
    >
      <Field id="account-name" label={t("accounts.name")} error={errors.name?.message}>
        <Input id="account-name" autoComplete="off" {...form.register("name")} />
      </Field>
      <Field
        id="account-alias"
        label={t("accounts.alias")}
        hint={t("accounts.aliasHelp")}
        error={errors.alias?.message}
      >
        <Input
          id="account-alias"
          autoComplete="off"
          className="font-mono"
          placeholder={t("accounts.aliasHint")}
          {...form.register("alias")}
        />
      </Field>
      <Field
        id="account-external-id"
        label={t("accounts.externalId")}
        optional={t("form.optional")}
        hint={t("accounts.externalIdHelp")}
      >
        <Input id="account-external-id" autoComplete="off" className="font-mono" {...form.register("externalId")} />
      </Field>
      <Field id="account-side" label={t("accounts.normalSide")} hint={t("accounts.normalSideHelp")}>
        <Controller
          control={form.control}
          name="normalSide"
          render={({field}) => (
            <Select
              items={[
                {value: "debit", label: t("accounts.debit")},
                {value: "credit", label: t("accounts.credit")},
              ]}
              value={field.value}
              onValueChange={(side) => field.onChange(side === "credit" ? "credit" : "debit")}
            >
              <SelectTrigger id="account-side" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="debit">{t("accounts.debit")}</SelectItem>
                  <SelectItem value="credit">{t("accounts.credit")}</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          )}
        />
      </Field>
      <Controller
        control={form.control}
        name="allowOverdraft"
        render={({field}) => (
          <div className="flex items-start gap-3">
            <Switch
              id="account-overdraft"
              checked={field.value}
              onCheckedChange={field.onChange}
              aria-describedby="account-overdraft-hint"
            />
            <div className="grid gap-1">
              <Label htmlFor="account-overdraft" className="text-[13px]">
                {t("accounts.allowOverdraft")}
              </Label>
              <p id="account-overdraft-hint" className="text-xs text-muted-foreground">
                {t("accounts.allowOverdraftHelp")}
              </p>
            </div>
          </div>
        )}
      />
    </FormDialog>
  );
}

// buildTransactionColumns are the columns of a ledger's transactions; the description opens the transaction.
function buildTransactionColumns(t: TFunction<"ledger">): ColumnDef<Transaction>[] {
  return [
    {
      id: "description",
      accessorFn: (transaction) => transaction.description ?? "",
      header: t("transactions.description"),
      enableSorting: true,
      cell: ({row}) => (
        <Link to="/ledger/transactions/$transactionId" params={{transactionId: row.original.id}} className="link">
          {row.original.description || <span className="font-normal italic">{t("transactions.noDescription")}</span>}
        </Link>
      ),
    },
    {
      accessorKey: "type",
      header: t("transactions.type"),
      enableSorting: true,
      cell: ({row}) => <TransactionType type={row.original.type} />,
    },
    {
      id: "entries",
      accessorFn: (transaction) => transaction.entries.length,
      header: t("transactions.entries"),
      enableSorting: true,
      meta: {align: "right"},
    },
    {
      accessorKey: "created_at",
      header: t("transactions.createdAt"),
      enableSorting: true,
      meta: {align: "right"},
      cell: ({row}) => <DateTime value={row.original.created_at} className="text-muted-foreground" />,
    },
  ];
}

function TransactionsTab({ledgerId}: {ledgerId: string}) {
  const {t} = useTranslation("ledger");
  const me = useMe();
  const {data, error, isPending, refetch, fetchNextPage, hasNextPage, isFetchingNextPage} = useInfiniteQuery(
    transactionsQuery(ledgerId),
  );
  const transactions = data?.pages.flatMap((page) => page.data) ?? [];
  let action = null;
  if (canCall(me, "kura.createTransaction")) {
    action = <TransactionDialog ledgerId={ledgerId} />;
  } else if (!me.mfa && me.mfa_required) {
    action = (
      <Button variant="outline" title={t("transactions.stepUpHint")} onClick={() => signInAgain(readCurrentPath())}>
        <RiShieldCheckLine />
        {t("transactions.stepUp")}
      </Button>
    );
  }
  return (
    <div className="flex flex-col gap-4">
      <VolumeChart transactions={transactions} />
      <DataTable
        label={t("transactions.title")}
        columns={buildTransactionColumns(t)}
        data={transactions}
        isPending={isPending}
        error={error}
        onRetry={() => void refetch()}
        getRowId={(transaction) => transaction.id}
        search={{
          placeholder: t("transactions.search"),
          searchText: (transaction) => `${transaction.description ?? ""} ${transaction.external_id ?? ""}`,
        }}
        filters={[
          {
            columnId: "type",
            label: t("transactions.type"),
            options: transactionTypes.map((type) => ({value: type, label: t(`transactions.${type}`)})),
          },
        ]}
        toolbar={action}
        hasNextPage={hasNextPage}
        isFetchingNextPage={isFetchingNextPage}
        fetchNextPage={fetchNextPage}
        empty={
          <EmptyState
            icon={RiArrowLeftRightLine}
            title={t("transactions.empty")}
            description={t("transactions.emptyHint")}
          />
        }
      />
    </div>
  );
}
