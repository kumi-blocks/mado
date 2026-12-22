import {useState} from "react";
import {useQuery} from "@tanstack/react-query";
import {Link} from "@tanstack/react-router";
import {useTranslation} from "react-i18next";
import {Bar, BarChart, CartesianGrid, XAxis, YAxis} from "recharts";
import {RiBuilding2Line, RiCheckboxCircleLine, RiKey2Line, RiPauseCircleLine, RiStackLine} from "@remixicon/react";
import {ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig} from "@/components/ui/chart";
import {Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemTitle} from "@/components/ui/item";
import {Separator} from "@/components/ui/separator";
import {DateTime} from "@/components/data/DateTime";
import {EmptyState} from "@/components/data/EmptyState";
import {StatusBadge} from "@/components/data/StatusBadge";
import {canCall, useMe} from "@/api/session";
import {readTimeZone} from "@/lib/dates";
import {translateAction} from "@/lib/actions";
import {TenantStatusBadge} from "@/routes/ops/TenantsPage";
import {OperatorsNotice} from "@/routes/ops/OperatorsNotice";
import type {Tenant} from "@/routes/ops/queries";
import {ExpiringLicensesNotice} from "./LicenseNotices";
import {Panel, PanelBody, StatCard} from "./OverviewParts";
import {overviewAuditQuery, overviewKeysQuery, overviewPlansQuery, overviewTenantsQuery} from "./queries";

const months = 12;

interface MonthPoint {
  month: string;
  label: string;
  created: number;
}

// buildMonths answers how many tenants were created in each of the last months, oldest first.
function buildMonths(tenants: Tenant[], now: Date): MonthPoint[] {
  const timeZone = readTimeZone();
  const key = new Intl.DateTimeFormat("en-CA", {timeZone, year: "numeric", month: "2-digit"});
  const label = new Intl.DateTimeFormat("en", {timeZone, month: "short", year: "2-digit"});
  const points = new Map<string, MonthPoint>();
  for (let offset = months - 1; offset >= 0; offset--) {
    const date = new Date(now.getFullYear(), now.getMonth() - offset, 15);
    points.set(key.format(date), {month: key.format(date), label: label.format(date), created: 0});
  }
  for (const tenant of tenants) {
    const point = points.get(key.format(new Date(tenant.created_at)));
    if (point) point.created += 1;
  }
  return [...points.values()];
}

function needsAttention(tenant: Tenant): boolean {
  return (
    tenant.status === "suspended" ||
    tenant.status === "provisioning" ||
    (tenant.status !== "closed" && tenant.identity.applied_version < tenant.identity.desired_version)
  );
}

// PlatformOverview is Kumi's operations at a glance: the tenants by state, the ones that need an operator, the
// latest platform changes and the key every token is signed with.
export function PlatformOverview() {
  const {t} = useTranslation();
  const me = useMe();
  const readsTenants = canCall(me, "kanri.listTenants");
  const readsPlans = canCall(me, "kanri.listPlans");
  const readsAudit = canCall(me, "kagi.listAudit");
  const readsKeys = canCall(me, "kagi.listSigningKeys");

  const tenants = useQuery({...overviewTenantsQuery, enabled: readsTenants});
  const plans = useQuery({...overviewPlansQuery, enabled: readsPlans});
  const [now] = useState(() => new Date());
  const list = tenants.data?.tenants ?? [];
  const count = (status: Tenant["status"]) => list.filter((tenant) => tenant.status === status).length;
  const live = list.filter((tenant) => tenant.status !== "closed").length;
  const monthly = buildMonths(list, now);
  const attention = list.filter(needsAttention);
  const partial = Boolean(tenants.data?.next);

  return (
    <div className="grid gap-6">
      <OperatorsNotice linked />
      {canCall(me, "kanri.listLicenses") && <ExpiringLicensesNotice />}
      {(readsTenants || readsPlans) && (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {readsTenants && (
            <StatCard
              label={t("overview.stats.tenants")}
              icon={RiBuilding2Line}
              pending={tenants.isPending}
              error={tenants.error}
              value={live.toLocaleString("en")}
              hint={
                partial
                  ? t("overview.stats.tenantsPartial", {count: list.length})
                  : t("overview.stats.closed", {count: count("closed")})
              }
            />
          )}
          {readsTenants && (
            <StatCard
              label={t("overview.stats.active")}
              icon={RiCheckboxCircleLine}
              pending={tenants.isPending}
              error={tenants.error}
              value={count("active").toLocaleString("en")}
              hint={t("overview.stats.provisioning", {count: count("provisioning")})}
            />
          )}
          {readsTenants && (
            <StatCard
              label={t("overview.stats.suspended")}
              icon={RiPauseCircleLine}
              pending={tenants.isPending}
              error={tenants.error}
              value={count("suspended").toLocaleString("en")}
              hint={t("overview.stats.suspendedHint")}
            />
          )}
          {readsPlans && (
            <StatCard
              label={t("overview.stats.plans")}
              icon={RiStackLine}
              pending={plans.isPending}
              error={plans.error}
              value={(plans.data?.plans ?? []).length.toLocaleString("en")}
              hint={t("overview.stats.plansHint", {
                count: (plans.data?.plans ?? []).reduce((sum, plan) => sum + plan.latest_version, 0),
              })}
            />
          )}
        </div>
      )}
      {readsTenants && (
        <div className="grid gap-4 lg:grid-cols-3">
          <Panel
            title={t("overview.tenantsChart")}
            description={t("overview.tenantsChartHint", {months})}
            className="lg:col-span-2"
            link={{label: t("overview.openTenants"), to: "/ops/tenants"}}
          >
            <PanelBody
              pending={tenants.isPending}
              error={tenants.error}
              onRetry={() => void tenants.refetch()}
              rows={5}
            >
              <TenantsChart points={monthly} />
            </PanelBody>
          </Panel>
          <Panel title={t("overview.attention")} description={t("overview.attentionHint")}>
            <PanelBody pending={tenants.isPending} error={tenants.error} onRetry={() => void tenants.refetch()}>
              {attention.length === 0 ? (
                <EmptyState
                  icon={RiCheckboxCircleLine}
                  title={t("overview.allClear")}
                  description={t("overview.allClearHint")}
                />
              ) : (
                <ItemGroup className="-mx-2 gap-0">
                  {attention.slice(0, 6).map((tenant) => (
                    <Item
                      key={tenant.id}
                      size="xs"
                      render={<Link to="/ops/tenants/$tenantId" params={{tenantId: tenant.id}} />}
                    >
                      <ItemContent className="min-w-0">
                        <ItemTitle className="block w-full truncate">{tenant.name}</ItemTitle>
                        <ItemDescription className="truncate text-xs">
                          {tenant.identity.applied_version < tenant.identity.desired_version
                            ? t("overview.identityBehind")
                            : tenant.plan && `${tenant.plan.id} v${tenant.plan.version}`}
                        </ItemDescription>
                      </ItemContent>
                      <ItemActions>
                        <TenantStatusBadge status={tenant.status} />
                      </ItemActions>
                    </Item>
                  ))}
                </ItemGroup>
              )}
            </PanelBody>
          </Panel>
        </div>
      )}
      {(readsAudit || readsKeys) && (
        <div className="grid gap-4 lg:grid-cols-3">
          {readsAudit && <PlatformActivity tenants={list} className={readsKeys ? "lg:col-span-2" : "lg:col-span-3"} />}
          {readsKeys && <KeysPanel className={readsAudit ? undefined : "lg:col-span-3"} />}
        </div>
      )}
    </div>
  );
}

function TenantsChart({points}: {points: MonthPoint[]}) {
  const {t} = useTranslation();
  const config = {created: {label: t("overview.created"), color: "var(--primary)"}} satisfies ChartConfig;
  return (
    <ChartContainer
      config={config}
      className="aspect-auto h-full min-h-60 w-full flex-1"
      aria-label={t("overview.tenantsChart")}
    >
      <BarChart data={points} margin={{left: 4, right: 4, top: 8}}>
        <CartesianGrid vertical={false} />
        <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} />
        <YAxis tickLine={false} axisLine={false} width={28} allowDecimals={false} />
        <ChartTooltip cursor={false} content={<ChartTooltipContent labelKey="label" />} />
        <Bar dataKey="created" fill="var(--color-created)" radius={[4, 4, 0, 0]} fillOpacity={0.9} />
      </BarChart>
    </ChartContainer>
  );
}

function PlatformActivity({tenants, className}: {tenants: Tenant[]; className?: string}) {
  const {t} = useTranslation();
  const {t: ta} = useTranslation("audit");
  const audit = useQuery(overviewAuditQuery);
  const list = audit.data?.data ?? [];
  return (
    <Panel
      title={t("overview.platformActivity")}
      className={className}
      link={{label: t("overview.openTrail"), to: "/audit/platform"}}
    >
      <PanelBody pending={audit.isPending} error={audit.error} onRetry={() => void audit.refetch()} rows={6}>
        {list.length === 0 ? (
          <EmptyState title={t("overview.noActivity")} />
        ) : (
          <ItemGroup className="-mx-2 gap-0">
            {list.map((entry) => (
              <Item key={entry.id} size="xs">
                <span
                  aria-hidden
                  className={
                    entry.result === "failure"
                      ? "size-1.5 shrink-0 rounded-full bg-destructive"
                      : "size-1.5 shrink-0 rounded-full bg-muted-foreground/50"
                  }
                />
                <ItemContent className="min-w-0">
                  <ItemTitle className="block w-full truncate">{translateAction(ta, entry.action)}</ItemTitle>
                  <ItemDescription className="truncate text-xs">
                    {`${t(`overview.targets.${entry.target.type}`)} · ${readTargetName(tenants, entry.target)}`}
                  </ItemDescription>
                </ItemContent>
                <ItemActions className="text-xs text-muted-foreground">
                  <DateTime value={entry.created_at} format="relative" />
                </ItemActions>
              </Item>
            ))}
          </ItemGroup>
        )}
      </PanelBody>
    </Panel>
  );
}

function KeysPanel({className}: {className?: string}) {
  const {t} = useTranslation();
  const keys = useQuery(overviewKeysQuery);
  const list = keys.data?.data ?? [];
  const signing = list.find((key) => key.status === "signing");
  const others = list.filter((key) => key.status !== "signing");
  return (
    <Panel title={t("overview.keys")} className={className} link={{label: t("overview.openKeys"), to: "/ops/keys"}}>
      <PanelBody pending={keys.isPending} error={keys.error} onRetry={() => void keys.refetch()} rows={3}>
        {!signing ? (
          <EmptyState icon={RiKey2Line} title={t("overview.noSigningKey")} />
        ) : (
          <div className="grid gap-4">
            <div className="grid gap-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-muted-foreground">{t("overview.signingKey")}</span>
                <StatusBadge tone="success">{t("overview.signing")}</StatusBadge>
              </div>
              <code className="truncate font-mono text-sm">{signing.kid}</code>
              {signing.activated_at && (
                <span className="text-xs text-muted-foreground">
                  {t("overview.signingSince")} <DateTime value={signing.activated_at} format="relative" />
                </span>
              )}
            </div>
            {others.length > 0 && (
              <>
                <Separator />
                <ul className="grid gap-2 text-sm">
                  {others.map((key) => (
                    <li key={key.kid} className="flex items-center justify-between gap-2">
                      <code className="truncate font-mono text-xs text-muted-foreground">{key.kid}</code>
                      <StatusBadge tone="neutral">{t(`overview.keyStatus.${key.status}`)}</StatusBadge>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        )}
      </PanelBody>
    </Panel>
  );
}

function readTargetName(tenants: Tenant[], target: {type: string; id: string}): string {
  if (target.type !== "tenant") return target.id;
  return tenants.find((tenant) => tenant.id === target.id)?.name ?? target.id;
}
