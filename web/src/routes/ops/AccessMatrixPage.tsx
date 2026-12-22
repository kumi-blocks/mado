import {useQuery} from "@tanstack/react-query";
import type {ColumnDef} from "@tanstack/react-table";
import type {TFunction} from "i18next";
import {useTranslation} from "react-i18next";
import {RiShieldKeyholeLine} from "@remixicon/react";
import {Badge} from "@/components/ui/badge";
import {DataTable} from "@/components/data/DataTable";
import {EmptyState} from "@/components/data/EmptyState";
import {PageHeader} from "@/components/layout/PageHeader";
import type {CatalogScope} from "@/lib/scopes";
import {consoleCatalogQuery} from "@/routes/org/queries";

const reaches = ["own", "customers", "installation"] as const;

function translateCaller(t: TFunction<"ops">, caller: string): string {
  const [kind, service] = caller.split(":");
  return t(`access.callers.${kind}`, {service, defaultValue: caller});
}

// listNeeds answers what a scope asks for besides the token.
function listNeeds(t: TFunction<"ops">, scope: CatalogScope): string {
  const needs = [scope.money && "money", scope.step_up && "stepUp", scope.fresh_mfa && "freshMfa"] as const;
  return needs.flatMap((need) => (need ? [t(`access.needs.${need}`)] : [])).join(", ");
}

function buildColumns(t: TFunction<"ops">): ColumnDef<CatalogScope>[] {
  return [
    {accessorKey: "service", header: t("access.service"), enableSorting: true},
    {
      accessorKey: "name",
      header: t("access.scope"),
      enableSorting: true,
      cell: ({row}) => (
        <span className="grid">
          <code className="font-mono text-xs">{row.original.name}</code>
          <span className="text-xs text-muted-foreground">{row.original.description}</span>
        </span>
      ),
    },
    {
      id: "callers",
      header: t("access.caller"),
      cell: ({row}) => (
        <span className="flex flex-wrap gap-1">
          {(row.original.callers ?? []).map((caller) => (
            <Badge key={caller} variant="outline" className="font-normal">
              {translateCaller(t, caller)}
            </Badge>
          ))}
        </span>
      ),
    },
    {
      accessorKey: "tenant",
      header: t("access.tenant"),
      enableSorting: true,
      cell: ({row}) => t(`access.tenants.${row.original.tenant}`),
    },
    {
      id: "needs",
      header: t("access.asksFor"),
      cell: ({row}) => <span className="text-muted-foreground">{listNeeds(t, row.original) || "—"}</span>,
    },
    {
      id: "grants",
      header: t("access.gives"),
      cell: ({row}) => (
        <span className="text-muted-foreground">
          {row.original.grants ? t(`access.grants.${row.original.grants}`) : "—"}
        </span>
      ),
    },
  ];
}

// AccessMatrixPage is who may call what in the installed services, from the same contracts they refuse calls with
// (ADR 42, section 7).
export function AccessMatrixPage() {
  const {t} = useTranslation("ops");
  const {data, error, isPending, refetch} = useQuery(consoleCatalogQuery);
  const scopes = data?.scopes ?? [];
  const services = [...new Set(scopes.map((scope) => scope.service))].toSorted();
  return (
    <>
      <PageHeader title={t("access.title")} subtitle={t("access.subtitle")} />
      <DataTable
        label={t("access.title")}
        columns={buildColumns(t)}
        data={scopes}
        isPending={isPending}
        error={error}
        onRetry={() => void refetch()}
        getRowId={(scope) => scope.name}
        search={{
          placeholder: t("access.search"),
          searchText: (scope) => [scope.name, scope.description, ...(scope.callers ?? [])].join(" "),
        }}
        filters={[
          {
            columnId: "service",
            label: t("access.service"),
            options: services.map((service) => ({value: service, label: service})),
          },
          {
            columnId: "tenant",
            label: t("access.tenant"),
            options: reaches.map((reach) => ({value: reach, label: t(`access.tenants.${reach}`)})),
          },
        ]}
        empty={<EmptyState icon={RiShieldKeyholeLine} title={t("access.empty")} />}
      />
    </>
  );
}
