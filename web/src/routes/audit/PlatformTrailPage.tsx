import {useInfiniteQuery} from "@tanstack/react-query";
import type {ColumnDef} from "@tanstack/react-table";
import type {TFunction} from "i18next";
import {useTranslation} from "react-i18next";
import {RiFileHistoryLine} from "@remixicon/react";
import {formatDate} from "@/components/Field";
import {DataTable} from "@/components/data/DataTable";
import {EmptyState} from "@/components/data/EmptyState";
import {PageHeader} from "@/components/layout/PageHeader";
import {translateAction} from "@/lib/actions";
import {ActionName} from "./ActionName";
import {ActorName} from "./ActorName";
import {type PlatformEntry, platformEntriesQuery, type PlatformTargetType} from "./queries";
import {ResultBadge} from "./TrailPage";

const targetTypes: PlatformTargetType[] = [
  "tenant",
  "user",
  "app",
  "identity_provider",
  "signing_key",
  "messaging_provider",
  "login_settings",
];

function buildPlatformColumns(t: TFunction<"audit">): ColumnDef<PlatformEntry>[] {
  return [
    {
      id: "action",
      accessorFn: (entry) => translateAction(t, entry.action),
      header: t("trail.action"),
      enableSorting: true,
      cell: ({row}) => (
        <span className="font-medium">
          <ActionName action={row.original.action} />
        </span>
      ),
    },
    {
      id: "actor",
      accessorFn: (entry) => entry.actor.client_id || entry.actor.subject,
      header: t("trail.actor"),
      enableSorting: true,
      cell: ({row}) => {
        const {actor} = row.original;
        return actor.client_id ? (
          <span className="font-mono text-xs">{actor.client_id}</span>
        ) : (
          <ActorName actor={{id: actor.subject, type: "user"}} />
        );
      },
    },
    {
      id: "targetType",
      accessorFn: (entry) => entry.target.type,
      header: t("platform.targetType"),
      enableSorting: true,
      cell: ({row}) => t(`platform.targets.${row.original.target.type}`),
    },
    {
      id: "target",
      accessorFn: (entry) => entry.target.id,
      header: t("trail.target"),
      meta: {mono: true, className: "max-w-64 truncate text-xs"},
    },
    {
      id: "origin",
      accessorFn: (entry) => [entry.origin.channel, entry.origin.ip].filter(Boolean).join(" · "),
      header: t("trail.source"),
      meta: {className: "text-muted-foreground"},
    },
    {
      accessorKey: "result",
      header: t("trail.result"),
      enableSorting: true,
      cell: ({row}) => (
        <span className="inline-flex items-center gap-2">
          <ResultBadge result={row.original.result} />
          {row.original.error_code && <code className="font-mono text-xs">{row.original.error_code}</code>}
        </span>
      ),
    },
    {
      accessorKey: "created_at",
      header: t("trail.occurredAt"),
      enableSorting: true,
      meta: {align: "right", className: "text-muted-foreground"},
      cell: ({row}) => formatDate(row.original.created_at),
    },
  ];
}

// PlatformTrailPage is the platform's audit trail: Kagi's own record of what operators and apps changed, since the
// platform tenant has no Kiroku (ADR 32, point 1; ADR 25).
export function PlatformTrailPage() {
  const {t} = useTranslation("audit");
  const {data, error, isPending, refetch, fetchNextPage, hasNextPage, isFetchingNextPage} =
    useInfiniteQuery(platformEntriesQuery);
  const entries = data?.pages.flatMap((page) => page.data ?? []) ?? [];
  return (
    <>
      <PageHeader title={t("platform.title")} subtitle={t("platform.subtitle")} />
      <DataTable
        label={t("platform.title")}
        columns={buildPlatformColumns(t)}
        data={entries}
        isPending={isPending}
        error={error}
        onRetry={() => void refetch()}
        getRowId={(entry) => entry.id}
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
    </>
  );
}
