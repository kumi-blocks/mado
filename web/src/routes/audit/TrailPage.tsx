import {type FormEvent, useState} from "react";
import {useInfiniteQuery, useMutation, useQuery} from "@tanstack/react-query";
import {Link, useParams} from "@tanstack/react-router";
import {useTranslation} from "react-i18next";
import {DownloadIcon} from "lucide-react";
import {Badge} from "@/components/ui/badge";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {Select, SelectContent, SelectItem, SelectTrigger, SelectValue} from "@/components/ui/select";
import {Skeleton} from "@/components/ui/skeleton";
import {Table, TableBody, TableCell, TableHead, TableHeader, TableRow} from "@/components/ui/table";
import {PageHeader} from "@/components/layout/Shell";
import {Field, formatDate} from "@/components/Field";
import {FormDialog} from "@/components/FormDialog";
import {EmptyRow, LoadMore} from "@/components/LoadMore";
import {notifyProblem, ProblemAlert} from "@/components/ProblemAlert";
import {kiroku} from "@/api/client";
import {readData} from "@/api/problem";
import {canCall, useMe} from "@/api/session";
import {buildExportURL, entriesQuery, type EntryFilter, type ExportFormat, exportQuery} from "./queries";
import {translateAction} from "@/lib/actions";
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

export function TrailPage() {
  const {t} = useTranslation("audit");
  const me = useMe();
  const {tenant} = useParams({from: "/t/$tenant"});
  const [draft, setDraft] = useState(emptyDraft);
  const [filter, setFilter] = useState<EntryFilter>({});
  const {data, error, isPending, fetchNextPage, hasNextPage, isFetchingNextPage} = useInfiniteQuery(
    entriesQuery(filter),
  );
  const entries = data?.pages.flatMap((page) => page.data) ?? [];
  const change = (patch: Partial<FilterDraft>) => setDraft((current) => ({...current, ...patch}));
  const apply = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFilter(buildFilter(draft));
  };

  return (
    <>
      <PageHeader
        title={t("trail.title")}
        subtitle={t("trail.subtitle")}
        actions={canCall(me, "kiroku.createExport") ? <ExportDialog filter={filter} /> : undefined}
      />
      <form className="mb-4 grid grid-cols-2 items-end gap-3 md:grid-cols-4 xl:grid-cols-7" onSubmit={apply}>
        <Field id="filter-kind" label={t("trail.kind")}>
          <Select value={draft.kind} onValueChange={(kind) => change({kind})}>
            <SelectTrigger id="filter-kind" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={any}>{t("trail.allKinds")}</SelectItem>
              {kinds.map((kind) => (
                <SelectItem key={kind} value={kind}>
                  {t(`trail.${kind}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field id="filter-result" label={t("trail.result")}>
          <Select value={draft.result} onValueChange={(result) => change({result})}>
            <SelectTrigger id="filter-result" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={any}>{t("trail.allResults")}</SelectItem>
              {results.map((result) => (
                <SelectItem key={result} value={result}>
                  {t(`trail.${result}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field id="filter-actor" label={t("trail.actor")}>
          <Input id="filter-actor" value={draft.actor} onChange={(event) => change({actor: event.target.value})} />
        </Field>
        <Field id="filter-action" label={t("trail.action")}>
          <Input id="filter-action" value={draft.action} onChange={(event) => change({action: event.target.value})} />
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
        <div className="flex gap-2">
          <Button type="submit">{t("trail.filter")}</Button>
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              setDraft(emptyDraft);
              setFilter({});
            }}
          >
            {t("trail.clear")}
          </Button>
        </div>
      </form>
      {error && <ProblemAlert error={error} />}
      {isPending ? (
        <Skeleton className="h-40 w-full" />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("trail.occurredAt")}</TableHead>
              <TableHead>{t("trail.action")}</TableHead>
              <TableHead>{t("trail.actor")}</TableHead>
              <TableHead>{t("trail.target")}</TableHead>
              <TableHead>{t("trail.result")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {entries.map((entry) => (
              <TableRow key={entry.id}>
                <TableCell>
                  <Link
                    to="/t/$tenant/audit/entries/$entryId"
                    params={{tenant, entryId: entry.id}}
                    className="hover:underline"
                  >
                    {formatDate(entry.occurred_at)}
                  </Link>
                </TableCell>
                <TableCell>
                  <span title={entry.action}>{translateAction(t, entry.action)}</span>
                  <span className="block text-xs text-muted-foreground">{entry.source}</span>
                </TableCell>
                <TableCell>
                  <ActorName actor={entry.actor} />
                </TableCell>
                <TableCell className="font-mono text-xs">{`${entry.target.type}:${entry.target.id}`}</TableCell>
                <TableCell>
                  <Badge variant={entry.result === "failure" ? "destructive" : "secondary"}>
                    {t(`trail.${entry.result === "failure" ? "failure" : "success"}`)}
                  </Badge>
                </TableCell>
              </TableRow>
            ))}
            {entries.length === 0 && <EmptyRow columns={5} />}
          </TableBody>
        </Table>
      )}
      <LoadMore hasMore={hasNextPage} pending={isFetchingNextPage} onLoad={() => void fetchNextPage()} />
    </>
  );
}

const formats: ExportFormat[] = ["csv", "ndjson"];

function ExportDialog({filter}: {filter: EntryFilter}) {
  const {t} = useTranslation("audit");
  const {t: tc} = useTranslation();
  const [open, setOpen] = useState(false);
  const [format, setFormat] = useState<ExportFormat>("csv");
  const [exportId, setExportId] = useState("");
  const create = useMutation({
    mutationFn: () => readData(kiroku.POST("/kiroku/v1/exports", {body: {...filter, format}})),
    onSuccess: (created) => setExportId(created.id),
    onError: (error) => notifyProblem(error, tc),
  });

  return (
    <FormDialog
      label={t("exports.new")}
      description={t("exports.hint")}
      submitLabel={t("exports.new")}
      icon={<DownloadIcon />}
      triggerVariant="outline"
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setExportId("");
      }}
      pending={create.isPending}
      onSubmit={(event) => {
        event.preventDefault();
        create.mutate();
      }}
    >
      <Field id="export-format" label={t("exports.format")}>
        <Select value={format} onValueChange={(value) => setFormat(formats.find((f) => f === value) ?? "csv")}>
          <SelectTrigger id="export-format" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {formats.map((f) => (
              <SelectItem key={f} value={f}>
                {f.toUpperCase()}
              </SelectItem>
            ))}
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
    <output className="flex items-center justify-between gap-3 text-sm">
      {t("exports.ready", {count: data.entry_count})}
      <Button asChild size="sm">
        <a href={buildExportURL(exportId)} download>
          <DownloadIcon />
          {t("exports.download")}
        </a>
      </Button>
    </output>
  );
}
