import {useQuery} from "@tanstack/react-query";
import type {ColumnDef} from "@tanstack/react-table";
import type {TFunction} from "i18next";
import {useTranslation} from "react-i18next";
import {Layers} from "lucide-react";
import {DataTable} from "@/components/data/DataTable";
import {EmptyState} from "@/components/data/EmptyState";
import {PageHeader} from "@/components/layout/PageHeader";
import {formatDate} from "@/components/Field";
import {type Plan, plansQuery} from "./queries";

// buildPlanColumns are the columns of the plans' table: the ID the API knows a plan by, then its name and versions.
function buildPlanColumns(t: TFunction<"ops">): ColumnDef<Plan>[] {
  return [
    {accessorKey: "id", header: t("plans.id"), enableSorting: true, meta: {mono: true}},
    {
      accessorKey: "name",
      header: t("plans.name"),
      enableSorting: true,
      cell: ({row}) => <span className="font-medium">{row.original.name}</span>,
    },
    {accessorKey: "latest_version", header: t("plans.latestVersion"), enableSorting: true, meta: {align: "right"}},
    {
      accessorKey: "created_at",
      header: t("plans.createdAt"),
      enableSorting: true,
      meta: {align: "right", className: "text-muted-foreground"},
      cell: ({row}) => formatDate(row.original.created_at),
    },
  ];
}

export function PlansPage() {
  const {t} = useTranslation("ops");
  const {data, error, isPending, refetch} = useQuery(plansQuery);
  return (
    <>
      <PageHeader title={t("plans.title")} subtitle={t("plans.subtitle")} />
      <DataTable
        label={t("plans.title")}
        columns={buildPlanColumns(t)}
        data={data?.plans ?? []}
        isPending={isPending}
        error={error}
        onRetry={() => void refetch()}
        getRowId={(plan) => plan.id}
        search={{placeholder: t("plans.search"), searchText: (plan) => `${plan.name} ${plan.id}`}}
        initialSort={[{id: "id", desc: false}]}
        empty={<EmptyState icon={Layers} title={t("plans.empty")} description={t("plans.emptyHint")} />}
      />
    </>
  );
}
