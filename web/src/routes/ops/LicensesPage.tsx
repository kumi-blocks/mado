import {useState} from "react";
import {useQuery} from "@tanstack/react-query";
import {Link} from "@tanstack/react-router";
import type {ColumnDef} from "@tanstack/react-table";
import type {TFunction} from "i18next";
import {useTranslation} from "react-i18next";
import {RiFileShield2Line} from "@remixicon/react";
import {Button} from "@/components/ui/button";
import {Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue} from "@/components/ui/select";
import {DataTable} from "@/components/data/DataTable";
import {DateTime} from "@/components/data/DateTime";
import {EmptyState} from "@/components/data/EmptyState";
import {StatusBadge} from "@/components/data/StatusBadge";
import {PageHeader} from "@/components/layout/PageHeader";
import {canCall, useMe} from "@/api/session";
import {formatPlainDay} from "@/lib/dates";
import {LicenseStateBadge} from "@/routes/licenses/LicenseParts";
import {overviewTenantsQuery} from "@/routes/overview/queries";
import {type License, licensesQuery} from "./licenses";

const everyLicense = 3650;
const windows = [30, 60, 90, 365, everyLicense];

function buildColumns(t: TFunction<"ops">, readName: (tenantId: string) => string): ColumnDef<License>[] {
  return [
    {
      id: "tenant",
      accessorFn: (license) => readName(license.tenant_id),
      header: t("licenses.tenant"),
      enableSorting: true,
      cell: ({row}) => (
        <Link to="/ops/tenants/$tenantId" params={{tenantId: row.original.tenant_id}} className="link font-medium">
          {readName(row.original.tenant_id)}
        </Link>
      ),
    },
    {
      accessorKey: "state",
      header: t("licenses.state"),
      cell: ({row}) => (
        <span className="flex flex-wrap gap-1">
          <LicenseStateBadge state={row.original.state} />
          {!row.original.matches_contract && <StatusBadge tone="warning">{t("licenses.differs")}</StatusBadge>}
        </span>
      ),
    },
    {
      accessorKey: "contract_ends_on",
      header: t("licenses.contractEnd"),
      enableSorting: true,
      meta: {align: "right"},
      cell: ({row}) => (row.original.contract_ends_on ? formatPlainDay(row.original.contract_ends_on) : "—"),
    },
    {
      accessorKey: "expires_at",
      header: t("licenses.expires"),
      enableSorting: true,
      meta: {align: "right"},
      cell: ({row}) => <DateTime value={row.original.expires_at} format="day" />,
    },
    {
      id: "left",
      accessorKey: "expires_at",
      header: t("licenses.left"),
      meta: {align: "right", className: "text-muted-foreground"},
      cell: ({row}) => <DateTime value={row.original.expires_at} format="relative" />,
    },
  ];
}

// LicensesPage is Operations > Licenses: what expires soon across every installation, so a new license reaches the
// customer in time. Issuing one starts at its tenant (ADR 39).
export function LicensesPage() {
  const {t} = useTranslation("ops");
  const {t: tc} = useTranslation();
  const me = useMe();
  const [days, setDays] = useState(60);
  const licenses = useQuery(licensesQuery(days));
  const tenants = useQuery({...overviewTenantsQuery, enabled: canCall(me, "kanri.listTenants")});
  const names = new Map((tenants.data?.tenants ?? []).map((tenant) => [tenant.id, tenant.name]));
  const readName = (tenantId: string) =>
    tenantId === me.tenant_id ? tc("platformName") : (names.get(tenantId) ?? tenantId);
  const items = windows.map((window) => ({
    value: String(window),
    label: window === everyLicense ? t("licenses.everyWindow") : t("licenses.window", {days: window}),
  }));
  return (
    <>
      <PageHeader
        title={t("licenses.title")}
        subtitle={t("licenses.subtitle")}
        actions={
          canCall(me, "kanri.getTenant") && (
            <Button
              variant="outline"
              nativeButton={false}
              render={<Link to="/ops/tenants/$tenantId" params={{tenantId: me.tenant_id}} />}
            >
              {t("licenses.own")}
            </Button>
          )
        }
      />
      <DataTable
        label={t("licenses.title")}
        columns={buildColumns(t, readName)}
        data={licenses.data?.licenses ?? []}
        isPending={licenses.isPending}
        error={licenses.error}
        onRetry={() => void licenses.refetch()}
        getRowId={(license) => license.id}
        initialSort={[{id: "expires_at", desc: false}]}
        search={{
          placeholder: t("licenses.search"),
          searchText: (license) => `${readName(license.tenant_id)} ${license.tenant_id} ${license.id}`,
        }}
        toolbar={
          <Select items={items} value={String(days)} onValueChange={(value) => value && setDays(Number(value))}>
            <SelectTrigger aria-label={t("licenses.windowLabel")} className="w-auto min-w-48">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {items.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        }
        empty={
          <EmptyState icon={RiFileShield2Line} title={t("licenses.empty")} description={t("licenses.emptyHint")} />
        }
      />
    </>
  );
}
