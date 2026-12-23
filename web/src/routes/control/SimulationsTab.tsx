import {useInfiniteQuery} from "@tanstack/react-query";
import {Link} from "@tanstack/react-router";
import type {ColumnDef} from "@tanstack/react-table";
import type {TFunction} from "i18next";
import {useTranslation} from "react-i18next";
import {RiFlaskLine} from "@remixicon/react";
import {DataTable} from "@/components/data/DataTable";
import {DateTime} from "@/components/data/DateTime";
import {EmptyState} from "@/components/data/EmptyState";
import {canCall, useMe} from "@/api/session";
import {formatDay} from "@/lib/dates";
import {ActorName} from "@/routes/audit/ActorName";
import {ModeBadge, SimulationStatusBadge} from "./Badges";
import {type Policy, simulationsQuery, type SimulationSummary} from "./queries";

function buildSimulationColumns(t: TFunction<"control">, policy: Policy): ColumnDef<SimulationSummary>[] {
  return [
    {
      accessorKey: "created_at",
      header: t("simulations.createdAt"),
      cell: ({row}) => (
        <Link
          to="/control/policies/$policyId/simulations/$simulationId"
          params={{policyId: policy.id, simulationId: row.original.id}}
          className="link"
        >
          <DateTime value={row.original.created_at} />
        </Link>
      ),
    },
    {accessorKey: "context", header: t("contexts.name"), meta: {mono: true}},
    {accessorKey: "mode", header: t("contexts.mode"), cell: ({row}) => <ModeBadge mode={row.original.mode} />},
    {
      id: "period",
      accessorFn: ({from, to}) => t("simulations.periodShown", {from: formatDay(from), to: formatDay(to)}),
      header: t("simulations.period"),
    },
    {
      id: "draft",
      header: t("simulations.draft"),
      cell: ({row: {original: simulation}}) => (
        <span className="grid">
          {t("simulations.draftShown", {revision: simulation.policy.revision})}
          {policy.revision > simulation.policy.revision && (
            <span className="text-xs text-muted-foreground">{t("simulations.olderDraft")}</span>
          )}
        </span>
      ),
    },
    {
      accessorKey: "requested_by",
      header: t("simulations.requestedBy"),
      cell: ({row}) => <ActorName actor={{id: row.original.requested_by, type: "user"}} />,
    },
    {
      accessorKey: "status",
      header: t("decisions.status"),
      cell: ({row}) => <SimulationStatusBadge status={row.original.status} />,
    },
  ];
}

export function SimulationsTab({policy}: {policy: Policy}) {
  const {t} = useTranslation("control");
  const me = useMe();
  const readable = canCall(me, "mamori.listSimulations");
  const query = useInfiniteQuery({...simulationsQuery(policy.id), enabled: readable});
  if (!readable) return <p className="text-sm text-muted-foreground">{t("simulations.readNeeds")}</p>;
  return (
    <DataTable
      label={t("simulations.title")}
      columns={buildSimulationColumns(t, policy)}
      data={query.data?.pages.flatMap((page) => page.data) ?? []}
      isPending={query.isPending}
      error={query.data ? undefined : query.error}
      onRetry={() => void query.refetch()}
      getRowId={(simulation) => simulation.id}
      hasNextPage={query.hasNextPage}
      isFetchingNextPage={query.isFetchingNextPage}
      fetchNextPage={query.fetchNextPage}
      empty={
        <EmptyState
          icon={RiFlaskLine}
          title={t("simulations.empty")}
          description={t(
            canCall(me, "mamori.createSimulation") ? "simulations.emptyHint" : "simulations.emptyReadOnly",
          )}
        />
      }
    />
  );
}
