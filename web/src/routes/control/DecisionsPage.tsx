import {useState} from "react";
import {useInfiniteQuery, useQuery} from "@tanstack/react-query";
import {Link, useNavigate, useSearch} from "@tanstack/react-router";
import type {ColumnDef} from "@tanstack/react-table";
import type {TFunction} from "i18next";
import {useTranslation} from "react-i18next";
import {RiAuctionLine} from "@remixicon/react";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue} from "@/components/ui/select";
import {DataTable} from "@/components/data/DataTable";
import {DateTime} from "@/components/data/DateTime";
import {EmptyState} from "@/components/data/EmptyState";
import {PageHeader} from "@/components/layout/PageHeader";
import {canCall, useMe} from "@/api/session";
import {DecisionStatusBadge, EffectBadge, ModeBadge} from "./Badges";
import {ControlAmount} from "./ControlAmount";
import {contextsQuery, type Decision, type DecisionFilter, decisionsQuery, type Effect} from "./queries";

const verdicts = ["allow", "review", "deny"] as const;
const everyVerdict = "*";
const contextPattern = /^[a-z0-9][a-z0-9_.:-]{0,127}$/;

function isVerdict(value: unknown): value is Effect {
  return verdicts.some((verdict) => verdict === value);
}

// readDecisionFilter keeps the filters of the address that Mamori takes.
export function readDecisionFilter(search: Record<string, unknown>): DecisionFilter {
  return {
    ...(typeof search.context === "string" && contextPattern.test(search.context) && {context: search.context}),
    ...(isVerdict(search.verdict) && {verdict: search.verdict}),
  };
}

function buildDecisionColumns(t: TFunction<"control">): ColumnDef<Decision>[] {
  return [
    {
      accessorKey: "created_at",
      header: t("decisions.createdAt"),
      cell: ({row}) => (
        <Link to="/control/decisions/$decisionId" params={{decisionId: row.original.id}} className="link">
          <DateTime value={row.original.created_at} />
        </Link>
      ),
    },
    {accessorKey: "context", header: t("contexts.name"), meta: {mono: true}},
    {accessorKey: "operation", header: t("decisions.operation"), meta: {mono: true}},
    {
      accessorKey: "amount",
      header: t("decisions.amount"),
      meta: {align: "right"},
      cell: ({row}) => <ControlAmount minor={row.original.amount} asset={row.original.asset} />,
    },
    {
      accessorKey: "verdict",
      header: t("decisions.verdict"),
      cell: ({row}) => <EffectBadge effect={row.original.verdict} />,
    },
    {
      accessorKey: "outcome",
      header: t("decisions.outcome"),
      cell: ({row}) => <EffectBadge effect={row.original.outcome} />,
    },
    {accessorKey: "mode", header: t("contexts.mode"), cell: ({row}) => <ModeBadge mode={row.original.mode} />},
    {
      accessorKey: "status",
      header: t("decisions.status"),
      cell: ({row}) => <DecisionStatusBadge status={row.original.status} late={row.original.late} />,
    },
  ];
}

// ContextFilter takes the whole name of a context, as Mamori does, and suggests the known ones to who may read them.
function ContextFilter({value, onApply}: {value: string; onApply: (context: string) => void}) {
  const {t} = useTranslation("control");
  const me = useMe();
  const [typed, setTyped] = useState(value);
  const contexts = useQuery({...contextsQuery, enabled: canCall(me, "mamori.listContexts")});
  const context = typed.trim();
  const valid = context === "" || contextPattern.test(context);
  const apply = () => {
    if (valid && context !== value) onApply(context);
  };
  return (
    <form
      className="flex items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        apply();
      }}
    >
      <Input
        type="search"
        list="decision-contexts"
        aria-label={t("contexts.name")}
        aria-invalid={!valid}
        title={valid ? undefined : t("errors.context")}
        placeholder={t("decisions.everyContext")}
        className="w-52 font-mono text-[13px]"
        value={typed}
        onChange={(event) => setTyped(event.target.value)}
        onBlur={apply}
      />
      <datalist id="decision-contexts">
        {(contexts.data ?? []).map((item) => (
          <option key={item.context} value={item.context}>
            {item.context}
          </option>
        ))}
      </datalist>
    </form>
  );
}

// DecisionsPage lists what the policies answered to the apps, the latest first. The filters stay in the address.
export function DecisionsPage() {
  const {t} = useTranslation("control");
  const navigate = useNavigate();
  const filter = readDecisionFilter(useSearch({strict: false}));
  const query = useInfiniteQuery(decisionsQuery(filter));
  const change = (part: DecisionFilter) =>
    void navigate({to: "/control/decisions", search: readDecisionFilter({...filter, ...part}), replace: true});
  const items = [
    {value: everyVerdict, label: t("decisions.everyVerdict")},
    ...verdicts.map((verdict) => ({value: verdict, label: t(`effects.${verdict}`)})),
  ];
  const filtered = filter.context !== undefined || filter.verdict !== undefined;

  return (
    <>
      <PageHeader title={t("decisions.title")} subtitle={t("decisions.subtitle")} />
      <DataTable
        key={`${filter.context ?? ""} ${filter.verdict ?? ""}`}
        label={t("decisions.title")}
        columns={buildDecisionColumns(t)}
        data={query.data?.pages.flatMap((page) => page.data) ?? []}
        isPending={query.isPending}
        error={query.error}
        onRetry={() => void query.refetch()}
        getRowId={(decision) => decision.id}
        toolbar={
          <>
            <ContextFilter value={filter.context ?? ""} onApply={(context) => change({context})} />
            <Select
              items={items}
              value={filter.verdict ?? everyVerdict}
              onValueChange={(value) => change({verdict: isVerdict(value) ? value : undefined})}
            >
              <SelectTrigger aria-label={t("decisions.verdict")} className="w-auto min-w-44">
                <span className="text-muted-foreground">{t("decisions.verdict")}:</span>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {items.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </>
        }
        hasNextPage={query.hasNextPage}
        isFetchingNextPage={query.isFetchingNextPage}
        fetchNextPage={query.fetchNextPage}
        empty={
          filtered ? (
            <EmptyState
              icon={RiAuctionLine}
              title={t("decisions.emptyFiltered")}
              action={
                <Button variant="outline" onClick={() => change({context: undefined, verdict: undefined})}>
                  {t("decisions.clear")}
                </Button>
              }
            />
          ) : (
            <EmptyState icon={RiAuctionLine} title={t("decisions.empty")} description={t("decisions.emptyHint")} />
          )
        }
      />
    </>
  );
}
