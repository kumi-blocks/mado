import {useState} from "react";
import {useInfiniteQuery} from "@tanstack/react-query";
import type {ColumnDef} from "@tanstack/react-table";
import type {TFunction} from "i18next";
import {useTranslation} from "react-i18next";
import {RiFileHistoryLine} from "@remixicon/react";
import {Badge} from "@/components/ui/badge";
import {Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle} from "@/components/ui/sheet";
import {DataTable} from "@/components/data/DataTable";
import {DateTime} from "@/components/data/DateTime";
import {type DetailItem, DetailList} from "@/components/data/DetailList";
import {EmptyState} from "@/components/data/EmptyState";
import {PageHeader} from "@/components/layout/PageHeader";
import {translateAction} from "@/lib/actions";
import {JsonBlock} from "@/routes/events/JsonBlock";
import {ActionName} from "./ActionName";
import {ActorAvatar, ActorName} from "./ActorName";
import {type PlatformEntry, platformEntriesQuery, type PlatformTargetType} from "./queries";
import {ResultBadge, TargetCell} from "./TrailPage";

const targetTypes: PlatformTargetType[] = [
  "tenant",
  "user",
  "app",
  "identity_provider",
  "signing_key",
  "messaging_provider",
  "login_settings",
];

function PlatformActor({actor}: {actor: PlatformEntry["actor"]}) {
  if (!actor.client_id) return <ActorName actor={{id: actor.subject, type: "user"}} />;
  return (
    <span className="flex max-w-44 min-w-0 items-center gap-2" title={actor.client_id}>
      <ActorAvatar type="app" name={actor.client_id} />
      <span className="truncate font-mono text-xs">{actor.client_id}</span>
    </span>
  );
}

function buildPlatformColumns(t: TFunction<"audit">, open: (entry: PlatformEntry) => void): ColumnDef<PlatformEntry>[] {
  return [
    {
      id: "action",
      accessorFn: (entry) => translateAction(t, entry.action),
      header: t("trail.action"),
      enableSorting: true,
      cell: ({row}) => (
        <button type="button" className="link text-left font-medium" onClick={() => open(row.original)}>
          <ActionName action={row.original.action} />
        </button>
      ),
    },
    {
      id: "actor",
      accessorFn: (entry) => entry.actor.client_id || entry.actor.subject,
      header: t("trail.actor"),
      enableSorting: true,
      cell: ({row}) => <PlatformActor actor={row.original.actor} />,
    },
    {
      id: "targetType",
      accessorFn: (entry) => entry.target.type,
      header: t("trail.target"),
      enableSorting: true,
      cell: ({row}) => (
        <TargetCell
          className="max-w-56"
          type={t(`platform.targets.${row.original.target.type}`)}
          id={row.original.target.id}
        />
      ),
    },
    {
      id: "origin",
      accessorFn: (entry) => [entry.origin.channel, entry.origin.ip].filter(Boolean).join(" · "),
      header: t("platform.origin"),
      cell: ({row}) => (
        <span className="text-muted-foreground" title={row.original.origin.ip}>
          {t(`platform.channels.${row.original.origin.channel}`)}
        </span>
      ),
    },
    {
      accessorKey: "result",
      header: t("trail.result"),
      enableSorting: true,
      cell: ({row}) => (
        <span className="inline-flex items-center gap-2">
          <ResultBadge result={row.original.result} />
          {row.original.error_code && (
            <Badge variant="outline" className="font-mono font-normal">
              {row.original.error_code}
            </Badge>
          )}
        </span>
      ),
    },
    {
      accessorKey: "created_at",
      header: t("trail.occurredAt"),
      enableSorting: true,
      meta: {align: "right"},
      cell: ({row}) => <DateTime value={row.original.created_at} className="text-muted-foreground" />,
    },
  ];
}

function EntrySheet({entry, onClose}: {entry: PlatformEntry | null; onClose: () => void}) {
  const {t} = useTranslation("audit");
  const items: DetailItem[] = entry
    ? [
        {label: t("trail.result"), value: <ResultBadge result={entry.result} />},
        ...(entry.error_code ? [{label: t("trail.errorCode"), value: entry.error_code, mono: true}] : []),
        {label: t("trail.actor"), value: <PlatformActor actor={entry.actor} />},
        {label: t("platform.subject"), value: entry.actor.subject, copy: entry.actor.subject},
        {label: t("platform.targetType"), value: t(`platform.targets.${entry.target.type}`)},
        {label: t("trail.target"), value: entry.target.id, copy: entry.target.id},
        {label: t("platform.origin"), value: t(`platform.channels.${entry.origin.channel}`)},
        ...(entry.origin.ip ? [{label: t("trail.clientIp"), value: entry.origin.ip, mono: true}] : []),
        {label: t("trail.actionCode"), value: entry.action, copy: entry.action},
        {label: t("platform.entryId"), value: entry.id, copy: entry.id},
      ]
    : [];
  return (
    <Sheet open={entry !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-full gap-0 data-[side=right]:sm:max-w-xl">
        {entry && (
          <>
            <SheetHeader className="border-b">
              <SheetTitle className="text-base font-semibold">
                <ActionName action={entry.action} />
              </SheetTitle>
              <SheetDescription>
                <DateTime value={entry.created_at} />
              </SheetDescription>
            </SheetHeader>
            <div className="flex flex-col gap-6 overflow-y-auto p-6">
              <DetailList items={items} className="sm:grid-cols-[minmax(7rem,9rem)_1fr]" />
              <JsonBlock title="entry.json" value={entry} copyLabel={t("platform.entry")} />
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

// PlatformTrailPage is the platform's audit trail: Kagi's own record of what operators and apps changed, since the
// platform tenant has no Kiroku (ADR 32, point 1; ADR 25). An entry opens on the side.
export function PlatformTrailPage() {
  const {t} = useTranslation("audit");
  const [opened, setOpened] = useState<PlatformEntry | null>(null);
  const {data, error, isPending, refetch, fetchNextPage, hasNextPage, isFetchingNextPage} =
    useInfiniteQuery(platformEntriesQuery);
  const entries = data?.pages.flatMap((page) => page.data ?? []) ?? [];
  return (
    <>
      <PageHeader title={t("platform.title")} subtitle={t("platform.subtitle")} />
      <DataTable
        label={t("platform.title")}
        columns={buildPlatformColumns(t, setOpened)}
        data={entries}
        isPending={isPending}
        error={error}
        onRetry={() => void refetch()}
        getRowId={(entry) => entry.id}
        initialSort={[{id: "created_at", desc: true}]}
        search={{
          placeholder: t("platform.search"),
          searchText: (entry) =>
            `${entry.action} ${translateAction(t, entry.action)} ${entry.actor.subject} ${entry.actor.client_id ?? ""} ${entry.target.id}`,
        }}
        filters={[
          {
            columnId: "result",
            label: t("trail.result"),
            options: (["success", "failure"] as const).map((result) => ({value: result, label: t(`trail.${result}`)})),
          },
          {
            columnId: "targetType",
            label: t("platform.targetType"),
            options: targetTypes.map((type) => ({value: type, label: t(`platform.targets.${type}`)})),
          },
        ]}
        hasNextPage={hasNextPage}
        isFetchingNextPage={isFetchingNextPage}
        fetchNextPage={fetchNextPage}
        empty={
          <EmptyState icon={RiFileHistoryLine} title={t("platform.empty")} description={t("platform.emptyHint")} />
        }
      />
      <EntrySheet entry={opened} onClose={() => setOpened(null)} />
    </>
  );
}
