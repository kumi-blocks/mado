import {useInfiniteQuery, useQuery, useQueryClient} from "@tanstack/react-query";
import {Link, useParams} from "@tanstack/react-router";
import type {ColumnDef} from "@tanstack/react-table";
import type {TFunction} from "i18next";
import {useTranslation} from "react-i18next";
import {RiHistoryLine} from "@remixicon/react";
import {toast} from "sonner";
import {Skeleton} from "@/components/ui/skeleton";
import {Tabs, TabsContent, TabsList, TabsTrigger} from "@/components/ui/tabs";
import {ConfirmAction} from "@/components/ConfirmAction";
import {DataTable} from "@/components/data/DataTable";
import {DateTime} from "@/components/data/DateTime";
import {DetailList} from "@/components/data/DetailList";
import {EmptyState} from "@/components/data/EmptyState";
import {BackLink, PageHeader} from "@/components/layout/PageHeader";
import {ProblemAlert} from "@/components/ProblemAlert";
import {mamori} from "@/api/client";
import {readData} from "@/api/problem";
import {canCall, useMe} from "@/api/session";
import {ActorName} from "@/routes/audit/ActorName";
import {DraftSection} from "./DraftEditor";
import {VersionInForce} from "./PoliciesPage";
import {policiesQuery, type Policy, policyQuery, policyVersionsQuery, type PolicyVersionSummary} from "./queries";
import {SimulationsTab} from "./SimulationsTab";

export function LoadingRecord() {
  return (
    <div className="grid gap-6" aria-busy>
      <Skeleton className="h-12 w-72" />
      <Skeleton className="h-28 w-full" />
      <Skeleton className="h-64 w-full" />
    </div>
  );
}

function describeKept(t: TFunction<"control">, {all, keys}: Policy["kept_metadata"]): string {
  if (all) return t("policies.keepsAll");
  return keys.length > 0 ? keys.join(", ") : t("policies.keepsNone");
}

// PolicyPage is one policy: the draft a person edits and publishes, and the versions that decided so far.
export function PolicyPage() {
  const {t} = useTranslation("control");
  const {policyId} = useParams({from: "/console/control/policies/$policyId"});
  const {data: policy, error, isPending, refetch} = useQuery(policyQuery(policyId));
  const back = <BackLink to="/control/policies" label={t("policies.title")} />;
  if (isPending) return <LoadingRecord />;
  if (error) {
    return (
      <>
        <PageHeader back={back} title={t("policies.one")} />
        <ProblemAlert error={error} onRetry={() => void refetch()} />
      </>
    );
  }
  return (
    <>
      <PageHeader back={back} title={policy.name} badges={<VersionInForce version={policy.published_version} />} />
      <div className="grid gap-8">
        <DetailList
          items={[
            {label: t("policies.id"), value: policy.id, copy: policy.id},
            {label: t("policies.createdAt"), value: <DateTime value={policy.created_at} />},
            {label: t("policies.updatedAt"), value: <DateTime value={policy.updated_at} />},
            {label: t("policies.keptMetadata"), value: describeKept(t, policy.kept_metadata)},
          ]}
        />
        <Tabs defaultValue="draft">
          <TabsList variant="line" className="w-full justify-start border-b">
            <TabsTrigger value="draft" className="flex-none">
              {t("policies.draft")}
            </TabsTrigger>
            <TabsTrigger value="versions" className="flex-none">
              {t("versions.title")}
            </TabsTrigger>
            <TabsTrigger value="simulations" className="flex-none">
              {t("simulations.title")}
            </TabsTrigger>
          </TabsList>
          <TabsContent value="draft" className="pt-4" keepMounted>
            <DraftSection policy={policy} />
          </TabsContent>
          <TabsContent value="versions" className="pt-4">
            <VersionsTab policy={policy} />
          </TabsContent>
          <TabsContent value="simulations" className="pt-4">
            <SimulationsTab policy={policy} />
          </TabsContent>
        </Tabs>
      </div>
    </>
  );
}

function RevertButton({policy, version}: {policy: Policy; version: number}) {
  const {t} = useTranslation("control");
  const queryClient = useQueryClient();
  const revert = async () => {
    try {
      const next = await readData(
        mamori.POST("/mamori/v1/policies/{policy_id}/revert", {
          params: {path: {policy_id: policy.id}},
          body: {version, published_version: policy.published_version ?? 0},
        }),
      );
      toast.success(t("versions.reverted", {version, next: next.version}));
    } finally {
      await queryClient.invalidateQueries({queryKey: policiesQuery.queryKey});
    }
  };
  return (
    <ConfirmAction
      size="sm"
      variant="ghost"
      label={t("versions.revert")}
      title={t("versions.revertTitle", {version})}
      description={t("versions.revertHint", {version})}
      stepUpOperation="mamori.revertPolicy"
      onConfirm={revert}
    />
  );
}

function buildVersionColumns(
  t: TFunction<"control">,
  policy: Policy,
  revertible: boolean,
): ColumnDef<PolicyVersionSummary>[] {
  return [
    {
      accessorKey: "version",
      header: t("versions.version"),
      cell: ({row: {original: version}}) => (
        <span className="flex flex-wrap items-center gap-2">
          <Link
            to="/control/policies/$policyId/versions/$version"
            params={{policyId: policy.id, version: String(version.version)}}
            className="link"
          >
            {t("versions.number", {version: version.version})}
          </Link>
          {version.version === policy.published_version && <VersionInForce version={version.version} />}
          {version.reverted_from !== undefined && (
            <span className="text-xs text-muted-foreground">
              {t("versions.revertedFrom", {version: version.reverted_from})}
            </span>
          )}
        </span>
      ),
    },
    {
      accessorKey: "published_by",
      header: t("versions.publishedBy"),
      cell: ({row}) => <ActorName actor={{id: row.original.published_by, type: "user"}} />,
    },
    {
      accessorKey: "published_at",
      header: t("versions.publishedAt"),
      cell: ({row}) => <DateTime value={row.original.published_at} className="text-muted-foreground" />,
    },
    ...(revertible
      ? [
          {
            id: "revert",
            header: "",
            meta: {align: "right" as const},
            cell: ({row}: {row: {original: PolicyVersionSummary}}) =>
              row.original.version !== policy.published_version && (
                <RevertButton policy={policy} version={row.original.version} />
              ),
          },
        ]
      : []),
  ];
}

function VersionsTab({policy}: {policy: Policy}) {
  const {t} = useTranslation("control");
  const me = useMe();
  const query = useInfiniteQuery(policyVersionsQuery(policy.id));
  return (
    <DataTable
      label={t("versions.title")}
      columns={buildVersionColumns(t, policy, canCall(me, "mamori.revertPolicy"))}
      data={query.data?.pages.flatMap((page) => page.data) ?? []}
      isPending={query.isPending}
      error={query.error}
      onRetry={() => void query.refetch()}
      getRowId={(version) => String(version.version)}
      hasNextPage={query.hasNextPage}
      isFetchingNextPage={query.isFetchingNextPage}
      fetchNextPage={query.fetchNextPage}
      empty={<EmptyState icon={RiHistoryLine} title={t("versions.empty")} description={t("versions.emptyHint")} />}
    />
  );
}
