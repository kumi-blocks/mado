import {type FormEvent, useState} from "react";
import {useInfiniteQuery, useMutation, useQuery} from "@tanstack/react-query";
import {Link} from "@tanstack/react-router";
import type {ColumnDef} from "@tanstack/react-table";
import type {TFunction} from "i18next";
import {useTranslation} from "react-i18next";
import {cn} from "cn";
import {
  RiCheckboxCircleLine,
  RiDownloadLine,
  RiErrorWarningLine,
  RiFileHistoryLine,
  RiFilter3Line,
  RiPuzzle2Line,
  RiSearchEyeLine,
  RiTimeLine,
  RiUserLine,
} from "@remixicon/react";
import {Alert, AlertAction, AlertDescription, AlertTitle} from "@/components/ui/alert";
import {Badge} from "@/components/ui/badge";
import {Button, buttonVariants} from "@/components/ui/button";
import {Field, FieldDescription, FieldGroup, FieldLabel} from "@/components/ui/field";
import {InputGroup, InputGroupAddon, InputGroupInput} from "@/components/ui/input-group";
import {Label} from "@/components/ui/label";
import {Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue} from "@/components/ui/select";
import {Spinner} from "@/components/ui/spinner";
import {ToggleGroup, ToggleGroupItem} from "@/components/ui/toggle-group";
import {DataTable} from "@/components/data/DataTable";
import {DateTime} from "@/components/data/DateTime";
import {EmptyState} from "@/components/data/EmptyState";
import {StatusBadge} from "@/components/data/StatusBadge";
import {PageHeader} from "@/components/layout/PageHeader";
import {FormDialog} from "@/components/FormDialog";
import {ProblemAlert} from "@/components/ProblemAlert";
import {kiroku} from "@/api/client";
import {readData} from "@/api/problem";
import {canCall, isExtensionOff, type Me, useMe} from "@/api/session";
import {translateAction} from "@/lib/actions";
import {
  buildExportURL,
  entriesQuery,
  type Entry,
  type EntryFilter,
  type ExportFormat,
  exportQuery,
  isOperatorAct,
  readActorText,
} from "./queries";
import {ActionName} from "./ActionName";
import {ActorName} from "./ActorName";
import {type DateRange, DateRangePicker, formatRange, readInstants} from "./DateRangePicker";

const any = "*";
const kinds = ["change", "access"] as const;
const results = ["success", "failure"] as const;
const platformSources = ["kagi", "kanri", "kiroku"];

// listSources answers the services whose facts can be in the trail: Kumi's own, with the products and extensions of the
// tenant.
function listSources(me: Me): string[] {
  const own = [...(me.products ?? []), ...(me.extensions ?? [])].map(({name}) => name);
  return [...new Set([...own, ...platformSources])];
}

interface FilterDraft {
  kind: string;
  result: string;
  source: string;
  actor: string;
  action: string;
  dates: DateRange | undefined;
}

const emptyDraft: FilterDraft = {kind: any, result: any, source: any, actor: "", action: "", dates: undefined};

// buildFilter answers the filter Kiroku receives for what the person picked; a range of days covers whole days.
export function buildFilter(draft: FilterDraft): EntryFilter {
  const {from, to} = readInstants(draft.dates);
  return {
    kind: kinds.find((kind) => kind === draft.kind),
    result: results.find((result) => result === draft.result),
    source: draft.source === any ? undefined : draft.source,
    actor: draft.actor.trim() || undefined,
    action: draft.action.trim() || undefined,
    from,
    to,
  };
}

function isFiltered(filter: EntryFilter): boolean {
  return Object.values(filter).some((value) => value !== undefined);
}

function isDraftEmpty(draft: FilterDraft): boolean {
  return (
    draft.kind === any &&
    draft.result === any &&
    draft.source === any &&
    !draft.actor &&
    !draft.action &&
    !draft.dates?.from
  );
}

// ResultBadge says whether the action succeeded, in a word and a colour.
export function ResultBadge({result}: {result: string}) {
  const {t} = useTranslation("audit");
  return result === "failure" ? (
    <StatusBadge tone="danger">{t("trail.failure")}</StatusBadge>
  ) : (
    <StatusBadge tone="success">{t("trail.success")}</StatusBadge>
  );
}

// TargetCell shows what an action touched: the kind of record and its ID in mono.
export function TargetCell({type, id, className}: {type: string; id: string; className?: string}) {
  return (
    <span className={cn("flex min-w-0 items-center gap-2", className)} title={`${type}:${id}`}>
      <Badge variant="outline" className="font-normal text-muted-foreground">
        {type}
      </Badge>
      <span className="truncate font-mono text-xs">{id}</span>
    </span>
  );
}

function buildEntryColumns(t: TFunction<"audit">): ColumnDef<Entry>[] {
  return [
    {
      id: "action",
      accessorFn: (entry) => translateAction(t, entry.action),
      header: t("trail.action"),
      enableSorting: true,
      cell: ({row}) => (
        <Link to="/audit/entries/$entryId" params={{entryId: row.original.id}} className="link font-medium">
          <ActionName action={row.original.action} />
        </Link>
      ),
    },
    {
      id: "actor",
      accessorFn: (entry) => readActorText(t, entry),
      header: t("trail.actor"),
      enableSorting: true,
      cell: ({row}) => (
        <ActorName actor={row.original.actor} isOperator={isOperatorAct(row.original)} className="max-w-52" />
      ),
    },
    {
      id: "target",
      accessorFn: (entry) => `${entry.target.type}:${entry.target.id}`,
      header: t("trail.target"),
      cell: ({row}) => <TargetCell className="max-w-72" type={row.original.target.type} id={row.original.target.id} />,
    },
    {
      accessorKey: "source",
      header: t("trail.source"),
      enableSorting: true,
      cell: ({row}) => (
        <span className="text-muted-foreground">{t(`sources.${row.original.source}`, row.original.source)}</span>
      ),
    },
    {
      accessorKey: "result",
      header: t("trail.result"),
      enableSorting: true,
      cell: ({row}) => <ResultBadge result={row.original.result} />,
    },
    {
      accessorKey: "occurred_at",
      header: t("trail.occurredAt"),
      enableSorting: true,
      meta: {align: "right"},
      cell: ({row}) => <DateTime value={row.original.occurred_at} className="text-muted-foreground" />,
    },
  ];
}

interface FilterSelectProps {
  id: string;
  label: string;
  allLabel: string;
  value: string;
  options: {value: string; label: string}[];
  onChange: (value: string) => void;
}

function FilterSelect({id, label, allLabel, value, options, onChange}: FilterSelectProps) {
  const items = [{value: any, label: allLabel}, ...options];
  return (
    <>
      <Label htmlFor={id} className="sr-only">
        {label}
      </Label>
      <Select items={items} value={value} onValueChange={(next) => onChange(next ?? any)}>
        <SelectTrigger id={id} className="w-auto min-w-28">
          <span className="text-muted-foreground">{label}:</span>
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
  );
}

// TrailPage is the audit trail: Kiroku filters the entries by kind, result, product, actor, action and days, and
// pages them by cursor; the table sorts what is loaded.
export function TrailPage() {
  const {t} = useTranslation("audit");
  const me = useMe();
  const off = isExtensionOff(me, "kiroku");
  const [draft, setDraft] = useState(emptyDraft);
  const [filter, setFilter] = useState<EntryFilter>({});
  const query = useInfiniteQuery(entriesQuery(filter));
  const entries = query.data?.pages.flatMap((page) => page.data) ?? [];
  const filtered = isFiltered(filter);
  const columns = buildEntryColumns(t);
  const change = (patch: Partial<FilterDraft>) => setDraft((current) => ({...current, ...patch}));
  const apply = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFilter(buildFilter(draft));
  };
  const clear = () => {
    setDraft(emptyDraft);
    setFilter({});
  };
  const pendingChanges = JSON.stringify(buildFilter(draft)) !== JSON.stringify(filter);

  return (
    <>
      <PageHeader
        title={t("trail.title")}
        subtitle={t("trail.subtitle")}
        actions={canCall(me, "kiroku.createExport") ? <ExportDialog filter={filter} dates={draft.dates} /> : undefined}
      />
      {off && (
        <Alert className="mb-4">
          <RiPuzzle2Line />
          <AlertTitle>{t("trail.off")}</AlertTitle>
          <AlertDescription>
            {t("trail.offHint")}{" "}
            {canCall(me, "kanri.getOwnTenant") && <Link to="/extensions">{t("trail.openExtensions")}</Link>}
          </AlertDescription>
        </Alert>
      )}
      <div className="flex flex-col gap-3">
        <form aria-label={t("trail.filters")} className="flex flex-wrap items-center gap-2" onSubmit={apply} noValidate>
          <FilterSelect
            id="filter-kind"
            label={t("trail.kind")}
            allLabel={t("trail.all")}
            value={draft.kind}
            options={kinds.map((kind) => ({value: kind, label: t(`trail.${kind}`)}))}
            onChange={(kind) => change({kind})}
          />
          <FilterSelect
            id="filter-result"
            label={t("trail.result")}
            allLabel={t("trail.all")}
            value={draft.result}
            options={results.map((result) => ({value: result, label: t(`trail.${result}`)}))}
            onChange={(result) => change({result})}
          />
          <FilterSelect
            id="filter-source"
            label={t("trail.source")}
            allLabel={t("trail.all")}
            value={draft.source}
            options={listSources(me).map((source) => ({
              value: source,
              label: t(`sources.${source}`, {defaultValue: source}),
            }))}
            onChange={(source) => change({source})}
          />
          <Label htmlFor="filter-dates" className="sr-only">
            {t("trail.dates")}
          </Label>
          <DateRangePicker id="filter-dates" value={draft.dates} onChange={(dates) => change({dates})} />
          <Label htmlFor="filter-actor" className="sr-only">
            {t("trail.actor")}
          </Label>
          <InputGroup className="w-full sm:w-40">
            <InputGroupAddon>
              <RiUserLine aria-hidden />
            </InputGroupAddon>
            <InputGroupInput
              id="filter-actor"
              autoComplete="off"
              placeholder={t("trail.actorPlaceholder")}
              value={draft.actor}
              onChange={(event) => change({actor: event.target.value})}
            />
          </InputGroup>
          <Label htmlFor="filter-action" className="sr-only">
            {t("trail.action")}
          </Label>
          <InputGroup className="w-full sm:w-48">
            <InputGroupAddon>
              <RiFilter3Line aria-hidden />
            </InputGroupAddon>
            <InputGroupInput
              id="filter-action"
              autoComplete="off"
              className="font-mono text-[13px]"
              placeholder={t("trail.actionPlaceholder")}
              value={draft.action}
              onChange={(event) => change({action: event.target.value})}
            />
          </InputGroup>
          <Button type="submit" variant={pendingChanges ? "default" : "outline"}>
            {t("trail.apply")}
          </Button>
          {(filtered || !isDraftEmpty(draft)) && (
            <Button type="button" variant="ghost" onClick={clear}>
              {t("trail.clear")}
            </Button>
          )}
        </form>
        <DataTable
          key={JSON.stringify(filter)}
          label={t("trail.list")}
          columns={columns}
          data={entries}
          isPending={query.isPending}
          error={query.error}
          onRetry={() => void query.refetch()}
          getRowId={(entry) => entry.id}
          initialSort={[{id: "occurred_at", desc: true}]}
          hasNextPage={query.hasNextPage}
          isFetchingNextPage={query.isFetchingNextPage}
          fetchNextPage={query.fetchNextPage}
          empty={
            filtered ? (
              <EmptyState
                icon={RiSearchEyeLine}
                title={t("trail.emptyFiltered")}
                description={t("trail.emptyFilteredHint")}
                action={
                  <Button variant="outline" size="sm" onClick={clear}>
                    {t("trail.clear")}
                  </Button>
                }
              />
            ) : (
              <EmptyState
                icon={RiFileHistoryLine}
                title={t("trail.empty")}
                description={off ? undefined : t("trail.emptyHint")}
              />
            )
          }
        />
      </div>
    </>
  );
}

const formats: ExportFormat[] = ["csv", "ndjson"];

function describeFilter(t: TFunction<"audit">, filter: EntryFilter, dates: DateRange | undefined): string[] {
  return [
    filter.kind && t(`trail.${filter.kind}`),
    filter.result && t(`trail.${filter.result}`),
    filter.source && t(`sources.${filter.source}`, {defaultValue: filter.source}),
    filter.actor && `${t("trail.actor")}: ${filter.actor}`,
    filter.action,
    filter.from && formatRange(dates),
  ].filter((part): part is string => Boolean(part));
}

function ExportDialog({filter, dates}: {filter: EntryFilter; dates: DateRange | undefined}) {
  const {t} = useTranslation("audit");
  const [open, setOpen] = useState(false);
  const [format, setFormat] = useState<ExportFormat>("csv");
  const [exportId, setExportId] = useState("");
  const create = useMutation({
    mutationFn: () => readData(kiroku.POST("/kiroku/v1/exports", {body: {...filter, format}})),
    onSuccess: (created) => setExportId(created.id),
  });
  const scope = describeFilter(t, filter, dates);
  return (
    <FormDialog
      label={t("exports.new")}
      description={t("exports.hint")}
      submitLabel={t("exports.submit")}
      icon={<RiDownloadLine data-icon="inline-start" />}
      triggerVariant="outline"
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) {
          setExportId("");
          create.reset();
        }
      }}
      pending={create.isPending}
      error={create.error}
      onSubmit={(event) => {
        event.preventDefault();
        create.mutate();
      }}
    >
      <FieldGroup>
        <Field>
          <FieldLabel>{t("exports.scope")}</FieldLabel>
          {scope.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {scope.map((part) => (
                <Badge key={part} variant="secondary" className="font-normal">
                  {part}
                </Badge>
              ))}
            </div>
          ) : (
            <FieldDescription>{t("exports.everything")}</FieldDescription>
          )}
        </Field>
        <Field>
          <FieldLabel id="export-format-label">{t("exports.format")}</FieldLabel>
          <ToggleGroup
            aria-labelledby="export-format-label"
            variant="outline"
            value={[format]}
            onValueChange={(next: string[]) => setFormat(formats.find((f) => f === next[0]) ?? format)}
          >
            {formats.map((f) => (
              <ToggleGroupItem key={f} value={f} className="px-4">
                {t(`exports.${f}`)}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <FieldDescription>{t(`exports.${format}Hint`)}</FieldDescription>
        </Field>
      </FieldGroup>
      {exportId && <ExportState exportId={exportId} />}
    </FormDialog>
  );
}

function ExportState({exportId}: {exportId: string}) {
  const {t} = useTranslation("audit");
  const {data, error} = useQuery(exportQuery(exportId));
  if (error) return <ProblemAlert error={error} />;
  if (!data || data.status === "pending") {
    return (
      <Alert>
        <Spinner />
        <AlertTitle>{t("exports.pending")}</AlertTitle>
      </Alert>
    );
  }
  if (data.status === "failed") {
    return (
      <Alert variant="destructive">
        <RiErrorWarningLine />
        <AlertTitle>{t("exports.failedTitle")}</AlertTitle>
        <AlertDescription>{t("exports.failed", {error: data.error ?? ""})}</AlertDescription>
      </Alert>
    );
  }
  if (data.status === "expired") {
    return (
      <Alert>
        <RiTimeLine />
        <AlertTitle>{t("exports.expired")}</AlertTitle>
      </Alert>
    );
  }
  return (
    <Alert>
      <RiCheckboxCircleLine />
      <AlertTitle>{t("exports.readyTitle")}</AlertTitle>
      <AlertDescription>{t("exports.ready", {count: data.entry_count})}</AlertDescription>
      <AlertAction>
        <a href={buildExportURL(exportId)} download className={buttonVariants({size: "sm"})}>
          <RiDownloadLine data-icon="inline-start" />
          {t("exports.download")}
        </a>
      </AlertAction>
    </Alert>
  );
}
