import {useState} from "react";
import {useQuery} from "@tanstack/react-query";
import {Link, useParams} from "@tanstack/react-router";
import type {ColumnDef} from "@tanstack/react-table";
import type {TFunction} from "i18next";
import {useTranslation} from "react-i18next";
import {RiAddLine, RiBox3Line, RiStackLine} from "@remixicon/react";
import {Button} from "@/components/ui/button";
import {Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue} from "@/components/ui/select";
import {Skeleton} from "@/components/ui/skeleton";
import {DataTable} from "@/components/data/DataTable";
import {DateTime} from "@/components/data/DateTime";
import {DetailList} from "@/components/data/DetailList";
import {EmptyState} from "@/components/data/EmptyState";
import {Section} from "@/components/data/Section";
import {StatusBadge} from "@/components/data/StatusBadge";
import {BackLink, PageHeader} from "@/components/layout/PageHeader";
import {ProblemAlert} from "@/components/ProblemAlert";
import {canCall, useMe} from "@/api/session";
import {translateExtension} from "@/routes/extensions/names";
import {translateProduct} from "./PlanTerms";
import {catalogQuery, type ExtensionTerms, type PlanVersion, planQuery, type ProductTerms} from "./queries";

interface ProductRow {
  name: string;
  terms: ProductTerms;
}

function readLimits(limits: Record<string, number>): string {
  return Object.entries(limits)
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([name, value]) => `${name} ${value}`)
    .join(", ");
}

function LimitList({limits}: {limits: Record<string, number>}) {
  const {t} = useTranslation("ops");
  const sorted = Object.entries(limits).toSorted(([a], [b]) => a.localeCompare(b));
  if (sorted.length === 0) return <span className="text-muted-foreground">{t("plans.none")}</span>;
  return (
    <span className="grid gap-0.5">
      {sorted.map(([name, value]) => (
        <span key={name} className="flex justify-between gap-4 text-xs">
          <code className="font-mono text-muted-foreground">{name}</code>
          <span className="font-mono tabular-nums">{value.toLocaleString("en")}</span>
        </span>
      ))}
    </span>
  );
}

interface ExtensionRow {
  name: string;
  terms: ExtensionTerms;
}

function buildExtensionColumns(t: TFunction<"ops">, te: TFunction<"extensions">): ColumnDef<ExtensionRow>[] {
  return [
    {id: "name", accessorFn: (row) => translateExtension(te, row.name), header: t("plans.extension")},
    {
      id: "rps",
      accessorFn: (row) => row.terms.rate?.rps.toLocaleString("en") ?? t("plans.extensionDefault"),
      header: t("tenants.rate"),
      meta: {align: "right"},
    },
    {
      id: "burst",
      accessorFn: (row) => row.terms.rate?.burst.toLocaleString("en") ?? t("plans.extensionDefault"),
      header: t("tenants.burst"),
      meta: {align: "right"},
    },
    {
      id: "limits",
      header: t("plans.limits"),
      cell: ({row}) => <LimitList limits={row.original.terms.resource_limits ?? {}} />,
    },
  ];
}

function buildTermsColumns(t: TFunction<"ops">): ColumnDef<ProductRow>[] {
  return [
    {
      id: "name",
      accessorFn: (row) => translateProduct(t, row.name),
      header: t("tenants.product"),
      enableSorting: true,
    },
    {
      id: "rps",
      accessorFn: (row) => row.terms.rate.rps,
      header: t("tenants.rate"),
      enableSorting: true,
      meta: {align: "right"},
    },
    {id: "burst", accessorFn: (row) => row.terms.rate.burst, header: t("tenants.burst"), meta: {align: "right"}},
    {
      id: "limits",
      accessorFn: (row) => readLimits(row.terms.resource_limits),
      header: t("plans.limits"),
      cell: ({row}) => <LimitList limits={row.original.terms.resource_limits} />,
    },
    {
      id: "meters",
      header: t("plans.meters"),
      cell: ({row}) => {
        const meters = row.original.terms.meters ?? [];
        if (meters.length === 0) return <span className="text-muted-foreground">{t("plans.none")}</span>;
        return (
          <span className="grid gap-0.5">
            {meters.map((meter) => (
              <span key={meter.name} className="text-xs">
                <code className="font-mono">{meter.name}</code>{" "}
                {t("plans.meterTerms", {
                  included: meter.included.toLocaleString("en"),
                  policy: t(`plans.quota.${meter.quota_policy}`),
                })}
              </span>
            ))}
          </span>
        );
      },
    },
  ];
}

function buildVersionColumns(t: TFunction<"ops">): ColumnDef<PlanVersion>[] {
  return [
    {accessorKey: "version", header: t("plans.version"), enableSorting: true, meta: {align: "right"}},
    {
      id: "products",
      accessorFn: (version) =>
        Object.keys(version.products)
          .map((name) => translateProduct(t, name))
          .toSorted()
          .join(", "),
      header: t("plans.products"),
    },
    {
      accessorKey: "created_at",
      header: t("plans.createdAt"),
      enableSorting: true,
      meta: {align: "right", className: "text-muted-foreground"},
      cell: ({row}) => <DateTime value={row.original.created_at} />,
    },
  ];
}

// PlanPage is one plan: its versions, which never change once published, and what the one picked gives each
// product. A new version starts from the latest (ADR 32, point 1; ADR 04).
export function PlanPage() {
  const {t} = useTranslation("ops");
  const {t: te} = useTranslation("extensions");
  const me = useMe();
  const {planId} = useParams({from: "/console/ops/plans/$planId"});
  const {data: plan, error, isPending, refetch} = useQuery(planQuery(planId));
  const catalog = useQuery(catalogQuery);
  const [picked, setPicked] = useState("");
  const back = <BackLink to="/ops/plans" label={t("plans.title")} />;

  if (isPending) {
    return (
      <div className="grid gap-6" aria-busy>
        <Skeleton className="h-12 w-72" />
        <Skeleton className="h-28 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }
  if (error) {
    return (
      <>
        <PageHeader back={back} title={t("plans.title")} />
        <ProblemAlert error={error} onRetry={() => void refetch()} />
      </>
    );
  }

  const versions = plan.versions ?? [];
  const latest = versions.at(-1);
  const shown = versions.find((version) => String(version.version) === picked) ?? latest;
  const products: ProductRow[] = shown ? Object.entries(shown.products).map(([name, terms]) => ({name, terms})) : [];
  const extensions: ExtensionRow[] = (catalog.data?.extensions ?? []).map((name) => ({
    name,
    terms: shown?.extensions[name] ?? {},
  }));
  const canPublish = canCall(me, "kanri.createPlanVersion");
  const newVersion = canPublish && (
    <Button nativeButton={false} render={<Link to="/ops/plans/$planId/new-version" params={{planId}} />}>
      <RiAddLine />
      {t("plans.newVersion")}
    </Button>
  );

  return (
    <>
      <PageHeader
        back={back}
        title={plan.name}
        subtitle={<span className="font-mono text-[13px]">{plan.id}</span>}
        badges={
          latest ? (
            <StatusBadge tone="info">{t("plans.versionBadge", {version: latest.version})}</StatusBadge>
          ) : (
            <StatusBadge tone="warning">{t("plans.noVersion")}</StatusBadge>
          )
        }
        actions={newVersion}
      />
      <div className="grid gap-8">
        <DetailList
          items={[
            {label: t("plans.id"), value: plan.id, copy: plan.id},
            {label: t("plans.name"), value: plan.name},
            {label: t("plans.latestVersion"), value: plan.latest_version || t("plans.noVersion")},
            {label: t("plans.createdAt"), value: <DateTime value={plan.created_at} />},
          ]}
        />
        {shown ? (
          <>
            <Section
              title={t("plans.terms", {version: shown.version})}
              description={t("plans.termsHint")}
              actions={
                versions.length > 1 && (
                  <Select
                    items={versions.map((version) => ({
                      value: String(version.version),
                      label: t("plans.versionBadge", {version: version.version}),
                    }))}
                    value={String(shown.version)}
                    onValueChange={(value) => value && setPicked(value)}
                  >
                    <SelectTrigger aria-label={t("plans.pickVersion")} className="w-40">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {versions.toReversed().map((version) => (
                          <SelectItem key={version.version} value={String(version.version)}>
                            {t("plans.versionBadge", {version: version.version})}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                )
              }
            >
              <DataTable
                label={t("plans.terms", {version: shown.version})}
                columns={buildTermsColumns(t)}
                data={products}
                isPending={false}
                getRowId={(row) => row.name}
                initialSort={[{id: "name", desc: false}]}
                empty={<EmptyState icon={RiBox3Line} title={t("plans.noProducts")} />}
              />
            </Section>
            <Section title={t("plans.extensions")} description={t("plans.extensionTermsHint")}>
              <DataTable
                label={t("plans.extensions")}
                columns={buildExtensionColumns(t, te)}
                data={extensions}
                isPending={catalog.isPending}
                error={catalog.error}
                onRetry={() => void catalog.refetch()}
                getRowId={(row) => row.name}
                empty={null}
              />
            </Section>
            <Section title={t("plans.versions")} description={t("plans.versionsHint")}>
              <DataTable
                label={t("plans.versions")}
                columns={buildVersionColumns(t)}
                data={versions}
                isPending={false}
                getRowId={(version) => String(version.version)}
                initialSort={[{id: "version", desc: true}]}
                empty={<EmptyState icon={RiStackLine} title={t("plans.noVersions")} />}
              />
            </Section>
          </>
        ) : (
          <EmptyState
            icon={RiStackLine}
            title={t("plans.noVersions")}
            description={t("plans.noVersionsHint")}
            action={newVersion}
          />
        )}
      </div>
    </>
  );
}
