import {useQuery} from "@tanstack/react-query";
import {Link} from "@tanstack/react-router";
import type {ColumnDef} from "@tanstack/react-table";
import type {TFunction} from "i18next";
import {useTranslation} from "react-i18next";
import {RiFileHistoryLine, RiShieldKeyholeLine} from "@remixicon/react";
import {canCall, useMe} from "@/api/session";
import {DataTable} from "@/components/data/DataTable";
import {DateTime} from "@/components/data/DateTime";
import {EmptyState} from "@/components/data/EmptyState";
import {Section} from "@/components/data/Section";
import {PageHeader} from "@/components/layout/PageHeader";
import type {CatalogScope} from "@/lib/scopes";
import {ActionName} from "@/routes/audit/ActionName";
import {ActorName} from "@/routes/audit/ActorName";
import {type Entry, kumiActsQuery} from "@/routes/audit/queries";
import {consoleCatalogQuery} from "./queries";

// describeScope says a scope in plain words, and as its contract does while the console has none for it.
function describeScope(t: TFunction<"org">, scope: CatalogScope): string {
  return t(`kumiAccess.scopes.${scope.name.replaceAll(":", "_")}`, {defaultValue: scope.description});
}

function describeCallers(t: TFunction<"org">, scope: CatalogScope): string {
  return (scope.callers ?? [])
    .map((caller) => {
      const [kind, service] = caller.split(":");
      return t(`kumiAccess.callers.${kind}`, {service, defaultValue: caller});
    })
    .join(", ");
}

// describeCheck says what stands before the action: nobody asks a service for a second factor.
function describeCheck(t: TFunction<"org">, scope: CatalogScope): string {
  if (scope.fresh_mfa) return t("kumiAccess.checks.freshMfa");
  return t(scope.callers?.includes("operator") ? "kumiAccess.checks.signedIn" : "kumiAccess.checks.automatic");
}

function buildScopeColumns(t: TFunction<"org">): ColumnDef<CatalogScope>[] {
  return [
    {
      id: "what",
      header: t("kumiAccess.what"),
      cell: ({row}) => <span className="whitespace-normal">{describeScope(t, row.original)}</span>,
    },
    {id: "who", header: t("kumiAccess.who"), cell: ({row}) => describeCallers(t, row.original)},
    {
      id: "check",
      header: t("kumiAccess.check"),
      cell: ({row}) => <span className="text-muted-foreground">{describeCheck(t, row.original)}</span>,
    },
  ];
}

function buildActColumns(t: TFunction<"org">): ColumnDef<Entry>[] {
  return [
    {
      id: "action",
      header: t("kumiAccess.act"),
      cell: ({row}) => (
        <Link to="/audit/entries/$entryId" params={{entryId: row.original.id}} className="link font-medium">
          <ActionName action={row.original.action} />
        </Link>
      ),
    },
    {id: "actor", header: t("kumiAccess.by"), cell: ({row}) => <ActorName actor={row.original.actor} isOperator />},
    {
      accessorKey: "occurred_at",
      header: t("kumiAccess.when"),
      enableSorting: true,
      meta: {align: "right", className: "text-muted-foreground"},
      cell: ({row}) => <DateTime value={row.original.occurred_at} />,
    },
  ];
}

// KumiAccessPage tells the customer what Kumi may do in its tenant, from the contracts of the services, and what it
// did, from the customer's own trail (ADR 42, section 7).
export function KumiAccessPage() {
  const {t} = useTranslation("org");
  const me = useMe();
  const {data, error, isPending, refetch} = useQuery(consoleCatalogQuery);
  return (
    <>
      <PageHeader title={t("kumiAccess.title")} subtitle={t("kumiAccess.subtitle")} />
      <div className="grid gap-8">
        <DataTable
          label={t("kumiAccess.title")}
          columns={buildScopeColumns(t)}
          data={(data?.scopes ?? []).filter((scope) => scope.tenant === "customers")}
          isPending={isPending}
          error={error}
          onRetry={() => void refetch()}
          getRowId={(scope) => scope.name}
          empty={<EmptyState icon={RiShieldKeyholeLine} title={t("kumiAccess.empty")} />}
        />
        <Section title={t("kumiAccess.acts")} description={t("kumiAccess.actsHint")}>
          {canCall(me, "kiroku.listEntries") ? (
            <KumiActs />
          ) : (
            <p className="text-sm text-muted-foreground">{t("kumiAccess.noTrail")}</p>
          )}
        </Section>
      </div>
    </>
  );
}

function KumiActs() {
  const {t} = useTranslation("org");
  const {data, error, isPending, refetch} = useQuery(kumiActsQuery);
  return (
    <DataTable
      label={t("kumiAccess.acts")}
      columns={buildActColumns(t)}
      data={data ?? []}
      isPending={isPending}
      error={error}
      onRetry={() => void refetch()}
      getRowId={(entry) => entry.id}
      empty={<EmptyState icon={RiFileHistoryLine} title={t("kumiAccess.noActs")} />}
    />
  );
}
