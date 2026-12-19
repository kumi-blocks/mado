import {useInfiniteQuery, useQuery} from "@tanstack/react-query";
import {useNavigate, useSearch} from "@tanstack/react-router";
import type {ColumnDef} from "@tanstack/react-table";
import type {TFunction} from "i18next";
import {useTranslation} from "react-i18next";
import {RiBaseStationLine, RiBracesLine, RiBuilding2Line, RiDownloadLine} from "@remixicon/react";
import {toast} from "sonner";
import {Button} from "@/components/ui/button";
import {ConfirmAction} from "@/components/ConfirmAction";
import {Field} from "@/components/Field";
import {SearchSelect} from "@/components/Picker";
import {ProblemAlert} from "@/components/ProblemAlert";
import {DataTable} from "@/components/data/DataTable";
import {EmptyState} from "@/components/data/EmptyState";
import {Section} from "@/components/data/Section";
import {PageHeader} from "@/components/layout/PageHeader";
import {canCall, useMe} from "@/api/session";
import {useIdempotencyKey} from "@/lib/idempotency";
import {TenantStatusBadge} from "./TenantsPage";
import {type RegistryRecord, registryFileQuery, republishRegistry, tenantsQuery, type TenantStatus} from "./queries";
import {DateTime} from "@/components/data/DateTime";

const tenantStatuses: TenantStatus[] = ["provisioning", "active", "suspended", "closed"];

function buildRecordColumns(t: TFunction<"ops">): ColumnDef<RegistryRecord>[] {
  return [
    {accessorKey: "tenant_id", header: t("registry.tenantId"), meta: {mono: true}},
    {
      accessorKey: "status",
      header: t("tenants.status"),
      cell: ({row}) => {
        const status = tenantStatuses.find((known) => known === row.original.status);
        return status ? <TenantStatusBadge status={status} /> : row.original.status;
      },
    },
    {
      id: "plan",
      accessorFn: (record) => (record.plan ? `${record.plan.id} v${record.plan.version}` : ""),
      header: t("tenants.plan"),
      meta: {mono: true},
    },
    {
      id: "products",
      accessorFn: (record) => Object.keys(record.products).toSorted().join(", "),
      header: t("registry.products"),
      meta: {mono: true},
    },
    {accessorKey: "version", header: t("registry.version"), meta: {align: "right"}},
    {
      accessorKey: "updated_at",
      header: t("registry.updatedAt"),
      meta: {align: "right", className: "text-muted-foreground"},
      cell: ({row}) => <DateTime value={row.original.updated_at} />,
    },
  ];
}

// downloadRegistryFile saves the records as the tenants.json the installation reads with TENANCY_FEED=file.
function downloadRegistryFile(records: RegistryRecord[]) {
  const blob = new Blob([JSON.stringify(records, null, 2) + "\n"], {type: "application/json"});
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = "tenants.json";
  link.click();
  URL.revokeObjectURL(link.href);
}

// RegistryPage is Operations > Registry: the tenant registry the products read, published on the kanri.tenant.v1
// topic, the registry file of one tenant for an installation without the topic, and the republish of every live
// tenant for a topic lost or a product that starts fresh (ADR 32, point 1; ADR 13).
export function RegistryPage() {
  const {t} = useTranslation("ops");
  const me = useMe();
  const [key, renewKey] = useIdempotencyKey();

  const republish = async () => {
    const answer = await republishRegistry(key);
    renewKey();
    toast.success(t("registry.republished", {count: answer.tenants}));
  };

  return (
    <>
      <PageHeader
        title={t("registry.title")}
        subtitle={t("registry.subtitle")}
        actions={
          canCall(me, "kanri.republishRegistry") && (
            <ConfirmAction
              icon={<RiBaseStationLine />}
              label={t("registry.republish")}
              title={t("registry.republishTitle")}
              description={t("registry.republishHint")}
              stepUpOperation="kanri.republishRegistry"
              onConfirm={republish}
            />
          )
        }
      />
      {canCall(me, "kanri.getRegistryFile") && <RegistryFileSection />}
    </>
  );
}

function RegistryFileSection() {
  const {t} = useTranslation("ops");
  const me = useMe();
  const navigate = useNavigate();
  const search: {tenant?: string} = useSearch({strict: false});
  const tenantId = search.tenant ?? "";
  const tenantsList = useInfiniteQuery({...tenantsQuery, enabled: canCall(me, "kanri.listTenants")});
  const tenants = (tenantsList.data?.pages.flatMap((page) => page.tenants ?? []) ?? []).map((tenant) => ({
    value: tenant.id,
    label: tenant.name,
    description: tenant.id,
  }));
  const file = useQuery(registryFileQuery(tenantId));
  const records = file.data ?? [];

  return (
    <Section
      title={t("registry.file")}
      description={t("registry.fileHint")}
      actions={
        records.length > 0 && (
          <Button variant="outline" onClick={() => downloadRegistryFile(records)}>
            <RiDownloadLine />
            {t("registry.download")}
          </Button>
        )
      }
    >
      <div className="grid max-w-md gap-2">
        <Field id="registry-tenant" label={t("registry.tenant")}>
          <SearchSelect
            id="registry-tenant"
            options={tenants}
            value={tenantId}
            onChange={(value) => void navigate({to: "/ops/registry", search: value ? {tenant: value} : {}})}
            placeholder={t("people.tenantPlaceholder")}
            searchPlaceholder={t("people.tenantSearch")}
            emptyText={t("people.tenantEmpty")}
          />
        </Field>
        <ProblemAlert error={tenantsList.error} onRetry={() => void tenantsList.refetch()} />
      </div>
      {tenantId === "" ? (
        <EmptyState
          icon={RiBuilding2Line}
          title={t("registry.chooseTenant")}
          description={t("registry.chooseTenantHint")}
        />
      ) : (
        <DataTable
          label={t("registry.file")}
          columns={buildRecordColumns(t)}
          data={records}
          isPending={file.isPending}
          error={file.error}
          onRetry={() => void file.refetch()}
          getRowId={(record) => record.tenant_id}
          empty={<EmptyState icon={RiBracesLine} title={t("registry.empty")} description={t("registry.emptyHint")} />}
        />
      )}
    </Section>
  );
}
