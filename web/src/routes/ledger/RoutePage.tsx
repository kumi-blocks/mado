import {useState} from "react";
import {useInfiniteQuery, useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {useParams} from "@tanstack/react-router";
import type {ColumnDef} from "@tanstack/react-table";
import type {TFunction} from "i18next";
import {useTranslation} from "react-i18next";
import {RiCalculatorLine, RiPencilLine, RiPercentLine, RiShutDownLine} from "@remixicon/react";
import {toast} from "sonner";
import {Badge} from "@/components/ui/badge";
import {Input} from "@/components/ui/input";
import {Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue} from "@/components/ui/select";
import {DataTable} from "@/components/data/DataTable";
import {DateTime} from "@/components/data/DateTime";
import {DetailList} from "@/components/data/DetailList";
import {EmptyState} from "@/components/data/EmptyState";
import {Section} from "@/components/data/Section";
import {BackLink, PageHeader} from "@/components/layout/PageHeader";
import {ConfirmAction} from "@/components/ConfirmAction";
import {Field} from "@/components/Field";
import {FormDialog} from "@/components/FormDialog";
import {ProblemAlert} from "@/components/ProblemAlert";
import {kura} from "@/api/client";
import {readData} from "@/api/problem";
import {canCall, useMe} from "@/api/session";
import {useIdempotencyKey} from "@/lib/idempotency";
import {formatMinorUnits, toMinorUnits} from "@/lib/money";
import {
  type Account,
  accountsQuery,
  type Asset,
  assetsQuery,
  type Fee,
  type FeePackage,
  feePackageQuery,
  feeVersionQuery,
  holdersQuery,
  readScale,
  type Route,
  type RouteLeg,
  routeQuery,
  routeVersionQuery,
  type SimulatedLeg,
} from "./queries";
import {Amount, LoadingDetail, RouteStatus} from "./LedgerParts";
import {checkRouteLegs, readRouteLegDrafts, RouteLegsEditor} from "./RouteParts";
import {FeePackageDialog} from "./FeeEditor";

function readAccountName(accounts: Map<string, Account>, accountId: string): string {
  const account = accounts.get(accountId);
  return account ? `${account.name} (${account.alias})` : accountId;
}

function buildLegColumns(
  t: TFunction<"ledger">,
  assets: Asset[],
  accounts: Map<string, Account>,
): ColumnDef<RouteLeg>[] {
  return [
    {accessorKey: "name", header: t("routes.legName"), meta: {mono: true}},
    {
      accessorKey: "direction",
      header: t("transactions.direction"),
      cell: ({row}) => t(`accounts.${row.original.direction}`),
    },
    {
      id: "account",
      header: t("transactions.account"),
      cell: ({row}) =>
        row.original.account_param ? (
          <span>
            {t("routes.paramShown")} <code className="font-mono">{row.original.account_param}</code>
          </span>
        ) : (
          readAccountName(accounts, row.original.account_id ?? "")
        ),
    },
    {accessorKey: "asset", header: t("transactions.asset"), meta: {mono: true}},
    {
      id: "amount",
      header: t("transactions.amount"),
      meta: {align: "right"},
      cell: ({row}) => {
        const amount = row.original.amount;
        if (amount.source === "fixed" && amount.value) {
          return (
            <Amount minor={amount.value} scale={readScale(assets, row.original.asset)} asset={row.original.asset} />
          );
        }
        if (amount.source === "share") return t("routes.shareShown", {percent: (amount.basis_points ?? 0) / 100});
        return t("routes.sources.amount");
      },
    },
  ];
}

// RoutePage is one route: the legs of each version, its edit into a new version, its deactivation, and the fee
// package Kura adds to every transaction posted through it.
export function RoutePage() {
  const {t} = useTranslation("ledger");
  const me = useMe();
  const queryClient = useQueryClient();
  const {ledgerId, routeCode} = useParams({from: "/console/ledger/$ledgerId/routes/$routeCode"});
  const {data: route, error, isPending, refetch} = useQuery(routeQuery(ledgerId, routeCode));
  const assets = useInfiniteQuery(assetsQuery).data?.pages.flatMap((page) => page.data) ?? [];
  const accountList = useInfiniteQuery(accountsQuery(ledgerId)).data?.pages.flatMap((page) => page.data) ?? [];
  const accounts = new Map(accountList.map((account) => [account.id, account]));
  const [picked, setPicked] = useState(0);
  const shownVersion = picked > 0 && route && picked !== route.version ? picked : 0;
  const older = useQuery(routeVersionQuery(ledgerId, routeCode, shownVersion));
  const back = <BackLink to="/ledger/$ledgerId" params={{ledgerId}} label={t("routes.title")} />;
  if (isPending) return <LoadingDetail />;
  if (error) {
    return (
      <>
        <PageHeader back={back} title={t("routes.title")} />
        <ProblemAlert error={error} onRetry={() => void refetch()} />
      </>
    );
  }
  const shown = shownVersion > 0 ? older.data : route;
  const active = route.status === "active";
  const deactivate = async () => {
    const updated = await readData(
      kura.DELETE("/kura/v1/ledgers/{ledger_id}/routes/{route_code}", {
        params: {path: {ledger_id: ledgerId, route_code: routeCode}},
      }),
    );
    queryClient.setQueryData(routeQuery(ledgerId, routeCode).queryKey, updated);
    toast.success(t("routes.deactivated"));
    await queryClient.invalidateQueries({queryKey: ["kura", "routes", {ledgerId}]});
  };
  return (
    <>
      <PageHeader
        back={back}
        title={<span className="font-mono">{route.code}</span>}
        subtitle={route.description}
        badges={<RouteStatus status={route.status} />}
        actions={
          <>
            {canCall(me, "kura.updateRoute") && (
              <EditRouteDialog key={route.version} route={route} assets={assets} accounts={accountList} />
            )}
            {active && canCall(me, "kura.deactivateRoute") && (
              <ConfirmAction
                destructive
                icon={<RiShutDownLine />}
                label={t("routes.deactivate")}
                title={t("routes.deactivateTitle", {code: route.code})}
                description={t("routes.deactivateHint")}
                onConfirm={deactivate}
              />
            )}
          </>
        }
      />
      <div className="grid gap-8">
        <DetailList
          items={[
            {label: t("routes.id"), value: route.id, copy: route.id},
            {label: t("routes.code"), value: route.code, copy: route.code, mono: true},
            {label: t("routes.version"), value: route.version},
            {label: t("routes.createdAt"), value: <DateTime value={route.created_at} />},
          ]}
        />
        <Section
          title={t("routes.legsOf", {version: shown?.version ?? shownVersion})}
          description={t("routes.legsHint")}
          actions={
            route.version > 1 && (
              <Select
                items={Array.from({length: route.version}, (_, index) => route.version - index).map((version) => ({
                  value: String(version),
                  label: t("routes.versionShown", {version}),
                }))}
                value={String(shownVersion || route.version)}
                onValueChange={(value) => value && setPicked(Number(value))}
              >
                <SelectTrigger aria-label={t("routes.pickVersion")} className="w-40">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {Array.from({length: route.version}, (_, index) => route.version - index).map((version) => (
                      <SelectItem key={version} value={String(version)}>
                        {t("routes.versionShown", {version})}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            )
          }
        >
          <DataTable
            label={t("transactions.legs")}
            columns={buildLegColumns(t, assets, accounts)}
            data={shown?.legs ?? []}
            isPending={shownVersion > 0 && older.isPending}
            error={shownVersion > 0 ? older.error : null}
            onRetry={() => void older.refetch()}
            getRowId={(leg) => leg.name}
            empty={<EmptyState icon={RiPercentLine} title={t("routes.empty")} />}
          />
        </Section>
        {canCall(me, "kura.getFeePackage") && <FeesSection route={route} assets={assets} accounts={accountList} />}
      </div>
    </>
  );
}

function EditRouteDialog({route, assets, accounts}: {route: Route; assets: Asset[]; accounts: Account[]}) {
  const {t} = useTranslation("ledger");
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [key, renewKey] = useIdempotencyKey();
  const [description, setDescription] = useState(route.description ?? "");
  const [drafts, setDrafts] = useState(() => readRouteLegDrafts(route.legs, assets));
  const [invalid, setInvalid] = useState<Map<number, string[]>>(new Map());
  const save = useMutation({
    mutationFn: (legs: RouteLeg[]) =>
      readData(
        kura.PUT("/kura/v1/ledgers/{ledger_id}/routes/{route_code}", {
          params: {path: {ledger_id: route.ledger_id, route_code: route.code}, header: {"Idempotency-Key": key}},
          body: {description: description.trim() || undefined, legs},
        }),
      ),
    onSuccess: async (updated) => {
      renewKey();
      setOpen(false);
      queryClient.setQueryData(routeQuery(route.ledger_id, route.code).queryKey, updated);
      toast.success(t("routes.saved", {version: updated.version}));
      await queryClient.invalidateQueries({queryKey: ["kura", "routes", {ledgerId: route.ledger_id}]});
    },
  });
  return (
    <FormDialog
      wide
      label={t("routes.edit")}
      description={t("routes.editHint", {version: route.version + 1})}
      icon={<RiPencilLine />}
      triggerVariant="outline"
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setDrafts(readRouteLegDrafts(route.legs, assets));
        if (!next) save.reset();
      }}
      pending={save.isPending}
      error={save.error}
      submitLabel={t("routes.saveVersion", {version: route.version + 1})}
      onSubmit={(event) => {
        event.preventDefault();
        const checked = checkRouteLegs(drafts, assets);
        setInvalid(checked.invalid);
        if (checked.invalid.size === 0) save.mutate(checked.legs);
      }}
    >
      <Field id="route-edit-description" label={t("transactions.description")} optional={t("form.optional")}>
        <Input
          id="route-edit-description"
          autoComplete="off"
          value={description}
          onChange={(event) => setDescription(event.target.value)}
        />
      </Field>
      <RouteLegsEditor drafts={drafts} accounts={accounts} assets={assets} invalid={invalid} onChange={setDrafts} />
    </FormDialog>
  );
}

function describeFeeAccount(t: TFunction<"ledger">, accounts: Map<string, Account>, side: Fee["debit"]): string {
  if (side.account_param) return `${t("routes.paramShown")} ${side.account_param}`;
  return readAccountName(accounts, side.account_id ?? "");
}

function describeTiers(fee: Fee, scale: number): string {
  return fee.tiers
    .map((tier) => {
      const parts = [];
      if (tier.basis_points) parts.push(`${tier.basis_points / 100}%`);
      if (tier.fixed && tier.fixed !== "0") parts.push(formatMinorUnits(tier.fixed, scale));
      return `≥ ${formatMinorUnits(tier.from_amount, scale)}: ${parts.join(" + ") || "0"}`;
    })
    .join("; ");
}

function buildFeeColumns(t: TFunction<"ledger">, assets: Asset[], accounts: Map<string, Account>): ColumnDef<Fee>[] {
  return [
    {accessorKey: "name", header: t("fees.name"), meta: {mono: true}},
    {accessorKey: "asset", header: t("transactions.asset"), meta: {mono: true}},
    {id: "debit", header: t("fees.debit"), cell: ({row}) => describeFeeAccount(t, accounts, row.original.debit)},
    {id: "credit", header: t("fees.credit"), cell: ({row}) => describeFeeAccount(t, accounts, row.original.credit)},
    {
      id: "tiers",
      header: t("fees.tiers"),
      meta: {className: "text-xs tabular-nums"},
      cell: ({row}) => describeTiers(row.original, readScale(assets, row.original.asset)),
    },
  ];
}

function ExemptList({names, none}: {names: string[]; none: string}) {
  if (names.length === 0) return <span className="text-muted-foreground">{none}</span>;
  return (
    <span className="flex flex-wrap gap-1">
      {names.map((name) => (
        <Badge key={name} variant="secondary">
          {name}
        </Badge>
      ))}
    </span>
  );
}

function FeesSection({route, assets, accounts}: {route: Route; assets: Asset[]; accounts: Account[]}) {
  const {t} = useTranslation("ledger");
  const me = useMe();
  const queryClient = useQueryClient();
  const fees = useQuery(feePackageQuery(route.ledger_id, route.code));
  const [picked, setPicked] = useState(0);
  const current = fees.data;
  const shownVersion = picked > 0 && current && picked !== current.version ? picked : 0;
  const older = useQuery(feeVersionQuery(route.ledger_id, route.code, shownVersion));
  const shown: FeePackage | null | undefined = shownVersion > 0 ? older.data : current;
  const byId = new Map(accounts.map((account) => [account.id, account]));
  const holderList = useInfiniteQuery({...holdersQuery, enabled: canCall(me, "kura.listHolders")});
  const holders = holderList.data?.pages.flatMap((page) => page.data) ?? [];
  const holderNames = new Map(holders.map((holder) => [holder.id, holder.name]));
  const canWrite = canCall(me, "kura.putFeePackage");
  const deactivate = async () => {
    const updated = await readData(
      kura.DELETE("/kura/v1/ledgers/{ledger_id}/routes/{route_code}/fees", {
        params: {path: {ledger_id: route.ledger_id, route_code: route.code}},
      }),
    );
    queryClient.setQueryData(feePackageQuery(route.ledger_id, route.code).queryKey, updated);
    toast.success(t("fees.deactivated"));
  };
  const actions = (
    <div className="flex flex-wrap items-center gap-2">
      {current && current.version > 1 && (
        <Select
          items={Array.from({length: current.version}, (_, index) => current.version - index).map((version) => ({
            value: String(version),
            label: t("routes.versionShown", {version}),
          }))}
          value={String(shownVersion || current.version)}
          onValueChange={(value) => value && setPicked(Number(value))}
        >
          <SelectTrigger aria-label={t("fees.pickVersion")} className="w-40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {Array.from({length: current.version}, (_, index) => current.version - index).map((version) => (
                <SelectItem key={version} value={String(version)}>
                  {t("routes.versionShown", {version})}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      )}
      {canCall(me, "kura.simulateFees") && current?.status === "active" && (
        <SimulateFeesDialog route={route} assets={assets} accounts={accounts} />
      )}
      {canWrite && (
        <FeePackageDialog
          key={current?.version ?? 0}
          route={route}
          current={current ?? null}
          assets={assets}
          accounts={accounts}
          holders={holders}
        />
      )}
      {current?.status === "active" && canCall(me, "kura.deactivateFeePackage") && (
        <ConfirmAction
          destructive
          size="sm"
          icon={<RiShutDownLine />}
          label={t("fees.deactivate")}
          title={t("fees.deactivateTitle")}
          description={t("fees.deactivateHint")}
          onConfirm={deactivate}
        />
      )}
    </div>
  );
  return (
    <Section title={t("fees.title")} description={t("fees.hint")} actions={actions}>
      {fees.error ? (
        <ProblemAlert error={fees.error} onRetry={() => void fees.refetch()} />
      ) : fees.isPending ? (
        <p className="text-sm text-muted-foreground">{t("fees.loading")}</p>
      ) : !shown ? (
        shownVersion > 0 && older.error ? (
          <ProblemAlert error={older.error} onRetry={() => void older.refetch()} />
        ) : (
          <EmptyState icon={RiPercentLine} title={t("fees.empty")} description={t("fees.emptyHint")} />
        )
      ) : (
        <div className="grid gap-4">
          <DetailList
            items={[
              {label: t("fees.version"), value: shown.version},
              {label: t("fees.status"), value: <RouteStatus status={shown.status} />},
              {
                label: t("fees.freePerMonth"),
                value: shown.exemptions.free_per_month ?? t("fees.none"),
              },
              {
                label: t("fees.exemptAccounts"),
                value: (
                  <ExemptList
                    names={(shown.exemptions.account_ids ?? []).map((id) => readAccountName(byId, id))}
                    none={t("fees.none")}
                  />
                ),
              },
              {
                label: t("fees.exemptHolders"),
                value: (
                  <ExemptList
                    names={(shown.exemptions.holder_ids ?? []).map((id) => holderNames.get(id) ?? id)}
                    none={t("fees.none")}
                  />
                ),
              },
              {label: t("fees.createdAt"), value: <DateTime value={shown.created_at} />},
            ]}
          />
          <DataTable
            label={t("fees.title")}
            columns={buildFeeColumns(t, assets, byId)}
            data={shown.fees}
            isPending={false}
            getRowId={(fee) => fee.name}
            empty={<EmptyState icon={RiPercentLine} title={t("fees.empty")} />}
          />
        </div>
      )}
    </Section>
  );
}

function listRouteParams(route: Route): string[] {
  return [...new Set(route.legs.flatMap((leg) => (leg.account_param ? [leg.account_param] : [])))];
}

function SimulateFeesDialog({route, assets, accounts}: {route: Route; assets: Asset[]; accounts: Account[]}) {
  const {t} = useTranslation("ledger");
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [params, setParams] = useState<Record<string, string>>({});
  const [invalid, setInvalid] = useState(false);
  const asset = route.legs[0]?.asset ?? "";
  const scale = readScale(assets, asset);
  const byId = new Map(accounts.map((account) => [account.id, account]));
  const simulate = useMutation({
    mutationFn: (minor: string) =>
      readData(
        kura.POST("/kura/v1/ledgers/{ledger_id}/routes/{route_code}/fees/simulation", {
          params: {path: {ledger_id: route.ledger_id, route_code: route.code}},
          body: {amount: minor, accounts: params},
        }),
      ),
  });
  const routeParams = listRouteParams(route);
  return (
    <FormDialog
      wide
      label={t("fees.simulate")}
      description={t("fees.simulateHint")}
      icon={<RiCalculatorLine />}
      triggerVariant="outline"
      triggerSize="sm"
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) simulate.reset();
      }}
      pending={simulate.isPending}
      error={simulate.error}
      submitLabel={t("fees.simulate")}
      onSubmit={(event) => {
        event.preventDefault();
        const minor = toMinorUnits(amount, scale);
        setInvalid(minor === "");
        if (minor) simulate.mutate(minor);
      }}
    >
      <Field
        id="simulate-amount"
        label={t("transactions.amount")}
        hint={asset}
        error={invalid ? t("transactions.invalidAmount") : undefined}
      >
        <Input
          id="simulate-amount"
          inputMode="decimal"
          className="text-right tabular-nums"
          value={amount}
          onChange={(event) => setAmount(event.target.value)}
        />
      </Field>
      {routeParams.map((param) => (
        <Field key={param} id={`simulate-${param}`} label={param}>
          <Select
            items={accounts.map((account) => ({value: account.id, label: `${account.name} (${account.alias})`}))}
            value={params[param] ?? ""}
            onValueChange={(accountId) => setParams({...params, [param]: accountId ?? ""})}
          >
            <SelectTrigger id={`simulate-${param}`} className="w-full">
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
      ))}
      {simulate.data && (
        <DataTable
          label={t("fees.simulation")}
          columns={buildSimulatedColumns(t, assets, byId)}
          data={simulate.data.legs}
          isPending={false}
          getRowId={(leg) => `${leg.kind}/${leg.account_id}/${leg.direction}/${leg.amount}`}
          empty={<EmptyState icon={RiCalculatorLine} title={t("fees.empty")} />}
        />
      )}
    </FormDialog>
  );
}

function buildSimulatedColumns(
  t: TFunction<"ledger">,
  assets: Asset[],
  accounts: Map<string, Account>,
): ColumnDef<SimulatedLeg>[] {
  return [
    {accessorKey: "kind", header: t("transactions.kind"), cell: ({row}) => t(`transactions.${row.original.kind}`)},
    {
      id: "account",
      header: t("transactions.account"),
      cell: ({row}) => readAccountName(accounts, row.original.account_id),
    },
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
