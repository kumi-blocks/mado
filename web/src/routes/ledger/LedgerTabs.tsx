import {useState} from "react";
import {useInfiniteQuery, useMutation, useQueryClient} from "@tanstack/react-query";
import {Link, useNavigate} from "@tanstack/react-router";
import type {ColumnDef} from "@tanstack/react-table";
import type {TFunction} from "i18next";
import {useTranslation} from "react-i18next";
import {RiAddLine, RiCalendarCheckLine, RiCalendarScheduleLine, RiRouteLine} from "@remixicon/react";
import {toast} from "sonner";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {DataTable} from "@/components/data/DataTable";
import {EmptyState} from "@/components/data/EmptyState";
import {Field, formatDate} from "@/components/Field";
import {FormDialog} from "@/components/FormDialog";
import {kura} from "@/api/client";
import {readData} from "@/api/problem";
import {canCall, useMe} from "@/api/session";
import {useIdempotencyKey} from "@/lib/idempotency";
import {showCreated} from "@/lib/projection";
import {
  accountsQuery,
  assetsQuery,
  closesQuery,
  type DailyClose,
  type Route,
  routesQuery,
  type ScheduledTransaction,
  scheduledTransactionsQuery,
} from "./queries";
import {CloseStatus, MoneyStepUp, RouteStatus, ScheduledStatus} from "./LedgerParts";
import {buildRouteLeg, checkRouteLegs, RouteLegsEditor} from "./RouteParts";
import {TransactionDialog} from "./TransactionDialog";

function buildRouteColumns(t: TFunction<"ledger">, ledgerId: string): ColumnDef<Route>[] {
  return [
    {
      accessorKey: "code",
      header: t("routes.code"),
      enableSorting: true,
      meta: {mono: true},
      cell: ({row}) => (
        <Link
          to="/ledger/$ledgerId/routes/$routeCode"
          params={{ledgerId, routeCode: row.original.code}}
          className="text-primary hover:underline"
        >
          {row.original.code}
        </Link>
      ),
    },
    {
      id: "description",
      accessorFn: (route) => route.description ?? "",
      header: t("transactions.description"),
      cell: ({getValue}) =>
        getValue<string>() || <span className="text-muted-foreground">{t("transactions.noDescription")}</span>,
    },
    {
      accessorKey: "status",
      header: t("routes.status"),
      enableSorting: true,
      cell: ({row}) => <RouteStatus status={row.original.status} />,
    },
    {accessorKey: "version", header: t("routes.version"), enableSorting: true, meta: {align: "right"}},
    {
      id: "legs",
      accessorFn: (route) => route.legs.length,
      header: t("transactions.legs"),
      meta: {align: "right"},
    },
  ];
}

// RoutesTab lists the ledger's routes: named, versioned templates of legs a transaction posts through.
export function RoutesTab({ledgerId}: {ledgerId: string}) {
  const {t} = useTranslation("ledger");
  const me = useMe();
  const [creating, setCreating] = useState(false);
  const {data, error, isPending, refetch, fetchNextPage, hasNextPage, isFetchingNextPage} = useInfiniteQuery(
    routesQuery(ledgerId),
  );
  const creatable = canCall(me, "kura.createRoute");
  return (
    <DataTable
      label={t("routes.title")}
      columns={buildRouteColumns(t, ledgerId)}
      data={data?.pages.flatMap((page) => page.data) ?? []}
      isPending={isPending}
      error={error}
      onRetry={() => void refetch()}
      getRowId={(route) => route.code}
      search={{
        placeholder: t("routes.search"),
        searchText: (route) => `${route.code} ${route.description ?? ""}`,
      }}
      filters={[
        {
          columnId: "status",
          label: t("routes.status"),
          options: (["active", "inactive"] as const).map((status) => ({
            value: status,
            label: t(`routes.statuses.${status}`),
          })),
        },
      ]}
      toolbar={creatable && <CreateRouteDialog ledgerId={ledgerId} open={creating} onOpenChange={setCreating} />}
      hasNextPage={hasNextPage}
      isFetchingNextPage={isFetchingNextPage}
      fetchNextPage={fetchNextPage}
      empty={
        <EmptyState
          icon={RiRouteLine}
          title={t("routes.empty")}
          description={t("routes.emptyHint")}
          action={
            creatable && (
              <Button variant="outline" onClick={() => setCreating(true)}>
                <RiAddLine />
                {t("routes.new")}
              </Button>
            )
          }
        />
      }
    />
  );
}

interface CreateRouteProps {
  ledgerId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

function CreateRouteDialog({ledgerId, open, onOpenChange}: CreateRouteProps) {
  const {t} = useTranslation("ledger");
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [key, renewKey] = useIdempotencyKey();
  const [code, setCode] = useState("");
  const [description, setDescription] = useState("");
  const [drafts, setDrafts] = useState(() => [buildRouteLeg("debit"), buildRouteLeg("credit")]);
  const [invalid, setInvalid] = useState<Map<number, string[]>>(new Map());
  const [badCode, setBadCode] = useState(false);
  const accounts = useInfiniteQuery(accountsQuery(ledgerId)).data?.pages.flatMap((page) => page.data) ?? [];
  const assets = useInfiniteQuery(assetsQuery).data?.pages.flatMap((page) => page.data) ?? [];
  const create = useMutation({
    mutationFn: (legs: Route["legs"]) =>
      readData(
        kura.POST("/kura/v1/ledgers/{ledger_id}/routes", {
          params: {path: {ledger_id: ledgerId}, header: {"Idempotency-Key": key}},
          body: {code: code.trim(), description: description.trim() || undefined, legs},
        }),
      ),
    onSuccess: async (route) => {
      renewKey();
      onOpenChange(false);
      toast.success(t("routes.created", {code: route.code}));
      showCreated(queryClient, ["kura", "routes", {ledgerId}], route, ["kura", "routes", ledgerId, route.code]);
      await navigate({to: "/ledger/$ledgerId/routes/$routeCode", params: {ledgerId, routeCode: route.code}});
    },
  });
  return (
    <FormDialog
      wide
      label={t("routes.new")}
      description={t("routes.newHint")}
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) create.reset();
      }}
      pending={create.isPending}
      error={create.error}
      onSubmit={(event) => {
        event.preventDefault();
        const wrongCode = !/^[a-z][a-z0-9_.-]{0,63}$/.test(code.trim());
        const checked = checkRouteLegs(drafts, assets);
        setBadCode(wrongCode);
        setInvalid(checked.invalid);
        if (!wrongCode && checked.invalid.size === 0) create.mutate(checked.legs);
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          id="route-code"
          label={t("routes.code")}
          hint={t("routes.codeHint")}
          error={badCode ? t("routes.codeError") : undefined}
        >
          <Input
            id="route-code"
            autoComplete="off"
            className="font-mono"
            placeholder="pix-out"
            value={code}
            onChange={(event) => setCode(event.target.value)}
          />
        </Field>
        <Field id="route-description" label={t("transactions.description")} optional={t("form.optional")}>
          <Input
            id="route-description"
            autoComplete="off"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </Field>
      </div>
      <RouteLegsEditor drafts={drafts} accounts={accounts} assets={assets} invalid={invalid} onChange={setDrafts} />
    </FormDialog>
  );
}

function buildScheduledColumns(t: TFunction<"ledger">): ColumnDef<ScheduledTransaction>[] {
  return [
    {
      id: "description",
      accessorFn: (scheduled) => scheduled.description ?? "",
      header: t("transactions.description"),
      enableSorting: true,
      cell: ({row}) => (
        <Link
          to="/ledger/scheduled/$scheduledId"
          params={{scheduledId: row.original.id}}
          className="font-medium text-primary hover:underline"
        >
          {row.original.description || <span className="font-normal italic">{t("transactions.noDescription")}</span>}
        </Link>
      ),
    },
    {
      accessorKey: "status",
      header: t("scheduled.status"),
      enableSorting: true,
      cell: ({row}) => <ScheduledStatus status={row.original.status} />,
    },
    {
      id: "through",
      accessorFn: (scheduled) => scheduled.route_code ?? "",
      header: t("scheduled.through"),
      meta: {mono: true},
      cell: ({row}) =>
        row.original.route_code ? (
          `${row.original.route_code} v${row.original.route_version ?? ""}`
        ) : (
          <span className="font-sans text-muted-foreground">
            {t("scheduled.legsCount", {count: row.original.legs?.length ?? 0})}
          </span>
        ),
    },
    {
      accessorKey: "execute_at",
      header: t("scheduled.executeAt"),
      enableSorting: true,
      meta: {align: "right"},
      cell: ({row}) => formatDate(row.original.execute_at),
    },
  ];
}

// ScheduledTab lists the transactions waiting for their instant and those already posted, failed or canceled.
export function ScheduledTab({ledgerId}: {ledgerId: string}) {
  const {t} = useTranslation("ledger");
  const me = useMe();
  const {data, error, isPending, refetch, fetchNextPage, hasNextPage, isFetchingNextPage} = useInfiniteQuery(
    scheduledTransactionsQuery(ledgerId),
  );
  const action = canCall(me, "kura.createScheduledTransaction") ? (
    <TransactionDialog ledgerId={ledgerId} scheduled />
  ) : (
    <MoneyStepUp label={t("scheduled.stepUp")} />
  );
  return (
    <DataTable
      label={t("scheduled.title")}
      columns={buildScheduledColumns(t)}
      data={data?.pages.flatMap((page) => page.data) ?? []}
      isPending={isPending}
      error={error}
      onRetry={() => void refetch()}
      getRowId={(scheduled) => scheduled.id}
      search={{
        placeholder: t("transactions.search"),
        searchText: (scheduled) => `${scheduled.description ?? ""} ${scheduled.external_id ?? ""}`,
      }}
      filters={[
        {
          columnId: "status",
          label: t("scheduled.status"),
          options: (["scheduled", "posted", "failed", "canceled"] as const).map((status) => ({
            value: status,
            label: t(`scheduled.statuses.${status}`),
          })),
        },
      ]}
      initialSort={[{id: "execute_at", desc: true}]}
      toolbar={action}
      hasNextPage={hasNextPage}
      isFetchingNextPage={isFetchingNextPage}
      fetchNextPage={fetchNextPage}
      empty={
        <EmptyState icon={RiCalendarScheduleLine} title={t("scheduled.empty")} description={t("scheduled.emptyHint")} />
      }
    />
  );
}

function buildCloseColumns(t: TFunction<"ledger">, ledgerId: string): ColumnDef<DailyClose>[] {
  return [
    {
      accessorKey: "day",
      header: t("closes.day"),
      enableSorting: true,
      meta: {mono: true},
      cell: ({row}) => (
        <Link
          to="/ledger/$ledgerId/closes/$day"
          params={{ledgerId, day: row.original.day}}
          className="text-primary hover:underline"
        >
          {row.original.day}
        </Link>
      ),
    },
    {
      accessorKey: "status",
      header: t("closes.status"),
      enableSorting: true,
      cell: ({row}) => <CloseStatus status={row.original.status} />,
    },
    {accessorKey: "transactions_count", header: t("closes.transactions"), meta: {align: "right"}},
    {accessorKey: "balances_count", header: t("closes.balances"), meta: {align: "right"}},
    {
      accessorKey: "closed_at",
      header: t("closes.closedAt"),
      enableSorting: true,
      meta: {align: "right", className: "text-muted-foreground"},
      cell: ({row}) => formatDate(row.original.closed_at),
    },
  ];
}

// ClosesTab lists the ledger's daily closes: each day's totals and the checks Kura ran over them.
export function ClosesTab({ledgerId}: {ledgerId: string}) {
  const {t} = useTranslation("ledger");
  const {data, error, isPending, refetch, fetchNextPage, hasNextPage, isFetchingNextPage} = useInfiniteQuery(
    closesQuery(ledgerId),
  );
  return (
    <DataTable
      label={t("closes.title")}
      columns={buildCloseColumns(t, ledgerId)}
      data={data?.pages.flatMap((page) => page.data) ?? []}
      isPending={isPending}
      error={error}
      onRetry={() => void refetch()}
      getRowId={(close) => close.day}
      filters={[
        {
          columnId: "status",
          label: t("closes.status"),
          options: (["balanced", "unbalanced"] as const).map((status) => ({
            value: status,
            label: t(`closes.statuses.${status}`),
          })),
        },
      ]}
      initialSort={[{id: "day", desc: true}]}
      hasNextPage={hasNextPage}
      isFetchingNextPage={isFetchingNextPage}
      fetchNextPage={fetchNextPage}
      empty={<EmptyState icon={RiCalendarCheckLine} title={t("closes.empty")} description={t("closes.emptyHint")} />}
    />
  );
}
