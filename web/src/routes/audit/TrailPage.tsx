import {type FormEvent, useState} from "react";
import {useInfiniteQuery, useMutation, useQuery} from "@tanstack/react-query";
import {Link} from "@tanstack/react-router";
import type {ColumnDef} from "@tanstack/react-table";
import type {TFunction} from "i18next";
import {useTranslation} from "react-i18next";
import {RiDownloadLine, RiFileHistoryLine, RiSearchEyeLine} from "@remixicon/react";
import {Button, buttonVariants} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue} from "@/components/ui/select";
import {DataTable} from "@/components/data/DataTable";
import {EmptyState} from "@/components/data/EmptyState";
import {StatusBadge} from "@/components/data/StatusBadge";
import {PageHeader} from "@/components/layout/PageHeader";
import {Field, formatDate} from "@/components/Field";
import {FormDialog} from "@/components/FormDialog";
import {ProblemAlert} from "@/components/ProblemAlert";
import {kiroku} from "@/api/client";
import {readData} from "@/api/problem";
import {canCall, useMe} from "@/api/session";
import {translateAction} from "@/lib/actions";
import {buildExportURL, entriesQuery, type Entry, type EntryFilter, type ExportFormat, exportQuery} from "./queries";
import {ActionName} from "./ActionName";
import {ActorName} from "./ActorName";

const any = "*";
const kinds = ["change", "access"] as const;
const results = ["success", "failure"] as const;

interface FilterDraft {
  kind: string;
  result: string;
  actor: string;
  action: string;
  from: string;
  to: string;
}

const emptyDraft: FilterDraft = {kind: any, result: any, actor: "", action: "", from: "", to: ""};

export function buildFilter(draft: FilterDraft): EntryFilter {
  return {
    kind: kinds.find((kind) => kind === draft.kind),
    result: results.find((result) => result === draft.result),
    actor: draft.actor.trim() || undefined,
    action: draft.action.trim() || undefined,
    from: draft.from ? new Date(draft.from).toISOString() : undefined,
    to: draft.to ? new Date(draft.to).toISOString() : undefined,
  };
}

function isFiltered(filter: EntryFilter): boolean {
  return Object.values(filter).some((value) => value !== undefined);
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

function buildEntryColumns(t: TFunction<"audit">): ColumnDef<Entry>[] {
  return [
    {
      id: "action",
      accessorFn: (entry) => translateAction(t, entry.action),
      header: t("trail.action"),
      enableSorting: true,
      cell: ({row}) => (
        <Link
          to="/audit/entries/$entryId"
          params={{entryId: row.original.id}}
          className="font-medium text-primary hover:underline"
        >
          <ActionName action={row.original.action} />
        </Link>
      ),
    },
    {
      id: "actor",
      accessorFn: (entry) => entry.actor.label || entry.actor.id,
      header: t("trail.actor"),
      enableSorting: true,
      cell: ({row}) => <ActorName actor={row.original.actor} />,
    },
    {
      id: "target",
      accessorFn: (entry) => `${entry.target.type}:${entry.target.id}`,
      header: t("trail.target"),
      meta: {mono: true, className: "max-w-64 truncate text-xs"},
    },
    {
      accessorKey: "source",
      header: t("trail.source"),
      enableSorting: true,
      meta: {className: "text-muted-foreground"},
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
      meta: {align: "right", className: "text-muted-foreground"},
      cell: ({row}) => formatDate(row.original.occurred_at),
    },
  ];
}

// TrailPage is the audit trail: Kiroku filters the entries by kind, result, actor, action and dates, and pages them
// by cursor; the table sorts what is loaded.
export function TrailPage() {
  const {t} = useTranslation("audit");
  const me = useMe();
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

  return (
    <>
      <PageHeader
        title={t("trail.title")}
        subtitle={t("trail.subtitle")}
        actions={canCall(me, "kiroku.createExport") ? <ExportDialog filter={filter} /> : undefined}
      />
      <div className="grid gap-4">
        <form
          aria-label={t("trail.filters")}
          className="grid gap-3 rounded-lg border bg-card p-4"
          onSubmit={apply}
          noValidate
        >
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6">
            <Field id="filter-kind" label={t("trail.kind")}>
              <Select
                items={[
                  {value: any, label: t("trail.allKinds")},
                  ...kinds.map((kind) => ({value: kind, label: t(`trail.${kind}`)})),
                ]}
                value={draft.kind}
                onValueChange={(kind) => change({kind: kind ?? any})}
              >
                <SelectTrigger id="filter-kind" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value={any}>{t("trail.allKinds")}</SelectItem>
                    {kinds.map((kind) => (
                      <SelectItem key={kind} value={kind}>
                        {t(`trail.${kind}`)}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
            <Field id="filter-result" label={t("trail.result")}>
              <Select
                items={[
                  {value: any, label: t("trail.allResults")},
                  ...results.map((result) => ({value: result, label: t(`trail.${result}`)})),
                ]}
                value={draft.result}
                onValueChange={(result) => change({result: result ?? any})}
              >
                <SelectTrigger id="filter-result" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value={any}>{t("trail.allResults")}</SelectItem>
                    {results.map((result) => (
                      <SelectItem key={result} value={result}>
                        {t(`trail.${result}`)}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
            <Field id="filter-actor" label={t("trail.actor")}>
              <Input
                id="filter-actor"
                autoComplete="off"
                placeholder={t("trail.actorPlaceholder")}
                value={draft.actor}
                onChange={(event) => change({actor: event.target.value})}
              />
            </Field>
            <Field id="filter-action" label={t("trail.action")}>
              <Input
                id="filter-action"
                autoComplete="off"
                className="font-mono text-[13px]"
                placeholder={t("trail.actionPlaceholder")}
                value={draft.action}
                onChange={(event) => change({action: event.target.value})}
              />
            </Field>
            <Field id="filter-from" label={t("trail.from")}>
              <Input
                id="filter-from"
                type="datetime-local"
                value={draft.from}
                onChange={(event) => change({from: event.target.value})}
              />
            </Field>
            <Field id="filter-to" label={t("trail.to")}>
              <Input
                id="filter-to"
                type="datetime-local"
                value={draft.to}
                onChange={(event) => change({to: event.target.value})}
              />
            </Field>
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            {(filtered || JSON.stringify(draft) !== JSON.stringify(emptyDraft)) && (
              <Button type="button" variant="ghost" onClick={clear}>
                {t("trail.clear")}
              </Button>
            )}
            <Button type="submit" variant="outline">
              {t("trail.apply")}
            </Button>
          </div>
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
              <EmptyState icon={RiFileHistoryLine} title={t("trail.empty")} description={t("trail.emptyHint")} />
            )
          }
        />
      </div>
    </>
  );
}

const formats: ExportFormat[] = ["csv", "ndjson"];

function ExportDialog({filter}: {filter: EntryFilter}) {
  const {t} = useTranslation("audit");
  const [open, setOpen] = useState(false);
  const [format, setFormat] = useState<ExportFormat>("csv");
  const [exportId, setExportId] = useState("");
  const create = useMutation({
    mutationFn: () => readData(kiroku.POST("/kiroku/v1/exports", {body: {...filter, format}})),
    onSuccess: (created) => setExportId(created.id),
  });

  return (
    <FormDialog
      label={t("exports.new")}
      description={t("exports.hint")}
      submitLabel={t("exports.submit")}
      icon={<RiDownloadLine />}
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
      <Field id="export-format" label={t("exports.format")}>
        <Select
          items={formats.map((f) => ({value: f, label: f.toUpperCase()}))}
          value={format}
          onValueChange={(value) => setFormat(formats.find((f) => f === value) ?? "csv")}
        >
          <SelectTrigger id="export-format" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {formats.map((f) => (
                <SelectItem key={f} value={f}>
                  {f.toUpperCase()}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </Field>
      {exportId && <ExportState exportId={exportId} />}
    </FormDialog>
  );
}

function ExportState({exportId}: {exportId: string}) {
  const {t} = useTranslation("audit");
  const {data, error} = useQuery(exportQuery(exportId));
  if (error) return <ProblemAlert error={error} />;
  if (!data || data.status === "pending") return <output className="block text-sm">{t("exports.pending")}</output>;
  if (data.status === "failed")
    return (
      <p role="alert" className="text-sm text-destructive">
        {t("exports.failed", {error: data.error ?? ""})}
      </p>
    );
  if (data.status === "expired") return <p className="text-sm text-muted-foreground">{t("exports.expired")}</p>;
  return (
    <output className="flex items-center justify-between gap-3 rounded-md border bg-muted/40 p-3 text-sm">
      {t("exports.ready", {count: data.entry_count})}
      <a href={buildExportURL(exportId)} download className={buttonVariants({size: "sm"})}>
        <RiDownloadLine />
        {t("exports.download")}
      </a>
    </output>
  );
}
